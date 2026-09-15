"""Account-scoped media recovery. Only the host persists playback caches."""
import base64
import hashlib
import io
import re
import tempfile
import time
import wave
from fractions import Fraction

from .live_assets import checked_path
from .live_keys import main_processes, discover_wcdb_keys
from .windows_accounts import mapped_accounts
from .live_import import read_database, AssetIndex, content_text
from .records import CollectorError

MAX_BYTES = 2_000_000_000
CHUNK = 512 * 1024


def voice_blob(connection, conversation, server_id, local_id, created):
    """Server identity first; local IDs alone are not unique across conversations."""
    if str(server_id or '0') != '0':
        clause, values = 'v.svr_id=?', (str(server_id),)
    else:
        clause, values = 'v.local_id=? AND v.create_time=?', (str(local_id), str(created))
    rows = connection.execute('SELECT v.voice_data FROM VoiceInfo v JOIN Name2Id n '
        'ON n.rowid=v.chat_name_id WHERE n.user_name=? AND '+clause+' LIMIT 2',
        (conversation, *values)).fetchall()
    if not rows or not isinstance(rows[0][0], bytes) or (len(rows)>1 and rows[0][0]!=rows[1][0]):
        return None
    return rows[0][0]


def decode_voice(data):
    import pysilk
    if len(data) > 16_000_000:
        raise CollectorError('MEDIA_SIZE', '这条语音超过安全读取上限')
    if data.startswith(b'RIFF') and data[8:12] == b'WAVE':
        output = io.BytesIO(data)
    elif data.startswith((b'#!SILK_V3', b'\x02#!SILK_V3')):
        pcm = io.BytesIO()
        pysilk.decode(io.BytesIO(data), pcm, 24000)
        output = io.BytesIO()
        with wave.open(output, 'wb') as writer:
            writer.setnchannels(1); writer.setsampwidth(2); writer.setframerate(24000)
            writer.writeframes(pcm.getvalue())
    else:
        raise CollectorError('VOICE_FORMAT', '语音原件已找到，但此编码尚无法播放')
    output.seek(0)
    with wave.open(output, 'rb') as reader:
        duration = reader.getnframes() / reader.getframerate()
    output.seek(0)
    return output, dict(extension='wav', mime='audio/wav', duration=duration, has_audio=True, transcoded=True)


def prepare_video(path, progress=lambda _: None):
    import av
    if not 0 < path.stat().st_size <= MAX_BYTES:
        raise CollectorError('MEDIA_SIZE', '视频超过 2 GB，仍可打开本地原件')
    with av.open(str(path)) as source:
        if not source.streams.video:
            raise CollectorError('VIDEO_FORMAT', '附件中没有可播放的视频轨道')
        video = source.streams.video[0]
        duration = float(source.duration or 0) / av.time_base
        audio = source.streams.audio[0] if source.streams.audio else None
        meta = dict(extension='mp4', mime='video/mp4', duration=duration,
            width=video.width, height=video.height, has_audio=audio is not None,
            source_codec=video.codec_context.name, transcoded=False)
        frame = next(source.decode(video=0), None)
        if frame is None:
            raise CollectorError('VIDEO_EMPTY', '视频原件没有可解码的画面')
        poster = io.BytesIO(); picture = frame.to_image(); picture.thumbnail((720,720))
        picture.save(poster, format='JPEG', quality=85)
        meta['poster_data'] = base64.b64encode(poster.getvalue()).decode('ascii')
        compatible = video.codec_context.name == 'h264' and video.codec_context.format.name == 'yuv420p' and (audio is None or audio.codec_context.name in ('aac','mp3'))
    if compatible:
        return path.open('rb'), meta
    progress('正在准备兼容播放版本，原视频保留')
    output = tempfile.TemporaryFile()
    started = time.monotonic(); last = started
    try:
        with av.open(str(path)) as source, av.open(output, mode='w', format='mp4', options={'movflags':'frag_keyframe+empty_moov+default_base_moof'}) as target:
            original = source.streams.video[0]
            stream = target.add_stream('libx264', rate=original.average_rate or Fraction(25))
            stream.width = original.width + original.width % 2
            stream.height = original.height + original.height % 2
            stream.pix_fmt = 'yuv420p'
            stream.options = {'preset':'veryfast','crf':'20','threads':'2'}
            sound = target.add_stream('aac', rate=48000) if source.streams.audio else None
            if sound: sound.layout='stereo'; sound.bit_rate=128000
            resampler = av.AudioResampler(format='fltp',layout='stereo',rate=48000)
            first_pts = None
            for frame in source.decode(**({'video':0,'audio':0} if sound else {'video':0})):
                if time.monotonic()-started > 1200 or output.tell()>MAX_BYTES:
                    raise CollectorError('MEDIA_LIMIT','视频准备超过处理上限，可打开本地原件')
                if isinstance(frame, av.VideoFrame):
                    if first_pts is None: first_pts=frame.pts or 0
                    if frame.pts is not None: frame.pts-=first_pts
                    for packet in stream.encode(frame): target.mux(packet)
                else:
                    for sample in resampler.resample(frame):
                        sample.pts=None
                        for packet in sound.encode(sample): target.mux(packet)
                if time.monotonic()-last > 2:
                    progress('正在转换视频，请稍候'); last=time.monotonic()
            for packet in stream.encode(): target.mux(packet)
            if sound:
                for sample in resampler.resample(None):
                    sample.pts=None
                    for packet in sound.encode(sample): target.mux(packet)
                for packet in sound.encode(): target.mux(packet)
        output.seek(0)
        meta['transcoded']=True
        return output, meta
    except Exception:
        output.close()
        raise


def stream_media(request, emit, acknowledge):
    pids=[p['pid'] for p in main_processes()]
    roots=mapped_accounts(pids)
    if len(roots)!=1 or roots[0].name!=request.get('account_id'):
        raise CollectorError('ACCOUNT_UNAVAILABLE','请登录此内容对应的电脑微信账号')
    root=roots[0]; kind=request.get('kind')
    def progress(message): emit('status',dict(message=message))
    progress('正在查找本机原件')
    if kind=='audio':
        data=None
        for locator in (request.get('locators') or [])[:24]:
            try:
                path=checked_path(root,locator)
                if path.suffix.lower() in ('.silk','.wav') and path.stat().st_size<=16_000_000:
                    data=path.read_bytes();break
            except CollectorError:pass
        paths=list((root/'db_storage').rglob('media_*.db'))
        keys,_=discover_wcdb_keys(pids[0],paths) if data is None else ({},{})
        raw=request.get('raw') or {}
        for path in paths:
            if data:break
            if path not in keys: continue
            connection=read_database(path,keys[path])
            try:
                data=voice_blob(connection,request.get('conversation_id',''),raw.get('server_id'),raw.get('local_id'),raw.get('create_time'))
            finally: connection.close()
            if data: break
        if not data: raise CollectorError('VOICE_MISSING','本机声音库未找到这条语音，请先在微信中播放后重试')
        media,meta=decode_voice(data)
    elif kind=='video':
        locators=request.get('locators') or []
        if not isinstance(locators,list) or len(locators)>24: raise CollectorError('INVALID_ASSET','视频来源无效')
        paths=[]
        for locator in locators:
            try:
                path=checked_path(root,locator)
                if path.suffix.lower() in ('.mp4','.mov','.m4v'): paths.append(path)
            except CollectorError: pass
        if not paths:
            # A video downloaded after import can be found immediately by its recorded identity.
            raw=request.get('raw') or {}; original=raw.get('message_content','')
            if isinstance(original,dict): original=base64.b64decode(original.get('base64',''))
            original=content_text(original)
            record=dict(kind='video',conversation_id=request.get('conversation_id',''),source_id=str(raw.get('local_id','')),details={})
            AssetIndex(root).attach(record,original)
            paths=[checked_path(root,a['locator']) for a in record['details'].get('attachments',[]) if a['locator'].lower().endswith(('.mp4','.mov','.m4v'))]
        if not paths: raise CollectorError('VIDEO_MISSING','本机未找到视频原件，请先在微信中下载或播放后重试')
        media,meta=prepare_video(paths[0],progress)
    else:
        raise CollectorError('MEDIA_KIND','此消息不是视频或语音')
    try:
        acknowledge(emit('media_start',meta))
        digest=hashlib.sha256(); size=0
        while data:=media.read(CHUNK):
            size+=len(data)
            if size>MAX_BYTES: raise CollectorError('MEDIA_SIZE','媒体文件超过处理上限')
            digest.update(data)
            acknowledge(emit('media_chunk',dict(data=base64.b64encode(data).decode('ascii'))))
        emit('end',dict(size=size,sha256=digest.hexdigest()))
    finally: media.close()
