"""Read-only recovery of local avatars and image variants; host persists outputs."""
import base64
import hashlib
import io
import json
from pathlib import Path
from PIL import Image, ImageOps
from .live_import import read_database, content_text
from .live_keys import main_processes, discover_wcdb_keys, discover_image_config
from .windows_accounts import mapped_accounts
from .media_crypto import decrypt_dat_v2, wxgf_hevc_stream
from .records import CollectorError

AVATAR_HOSTS={'wx.qlogo.cn','thirdwx.qlogo.cn','mmhead.qpic.cn','mmbiz.qpic.cn'}

def avatar_url(value):
    from urllib.parse import urlsplit,urlunsplit
    parsed=urlsplit(value)
    if parsed.scheme not in ('http','https') or parsed.hostname not in AVATAR_HOSTS or parsed.username or parsed.password or parsed.port not in (None,80,443):
        raise ValueError('Avatar origin not permitted')
    return urlunsplit(('https',parsed.hostname,parsed.path,parsed.query,''))

def fetch_avatar(value):
    from urllib.request import build_opener,HTTPRedirectHandler,ProxyHandler,Request
    from urllib.error import HTTPError
    from urllib.parse import urljoin
    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self,*args):return None
    url=avatar_url(value);opener=build_opener(NoRedirect,ProxyHandler({}))
    for _ in range(3):
        try:
            with opener.open(Request(url,headers={'User-Agent':'LookWechat/0.1'}),timeout=6) as response:
                data=response.read(2_000_001)
                if len(data)>2_000_000:raise ValueError('Avatar too large')
                return decode_picture(data,avatar=True)
        except HTTPError as error:
            if error.code not in (301,302,303,307,308):raise
            url=avatar_url(urljoin(url,error.headers.get('Location','')))
    raise ValueError('Too many avatar redirects')


def visual_key(account, locator):
    return hashlib.sha256((account+'\0'+locator).encode('utf-8')).hexdigest()


def decode_picture(data, avatar=False):
    """Preserve native browser formats; convert HEIC/WXGF without pretending animation."""
    first_frame=False
    if data.startswith(b'wxgf'):
        import av
        with av.open(io.BytesIO(wxgf_hevc_stream(data)),format='hevc') as container:
            container.streams.video[0].codec_context.thread_count=1
            frame=next(container.decode(video=0),None)
            if frame is None:raise ValueError('No frame')
            image=frame.to_image()
        native=None;first_frame=True;format_name='WXGF'
    else:
        if data[4:8]==b'ftyp':
            import pillow_heif
            pillow_heif.register_heif_opener()
        image=Image.open(io.BytesIO(data));image.load();format_name=image.format or ''
        native={'JPEG':'jpg','PNG':'png','GIF':'gif','WEBP':'webp'}.get(format_name)
        first_frame=not native and getattr(image,'n_frames',1)>1
    if image.width*image.height>60_000_000:raise ValueError('Image exceeds display limit')
    animated=bool(native in ('gif','webp') and getattr(image,'n_frames',1)>1)
    image=ImageOps.exif_transpose(image)
    width,height=image.size
    if avatar:
        image.thumbnail((512,512));native=None;animated=False
        width,height=image.size
    thumb=image.copy();thumb.thumbnail((360,360))
    small=io.BytesIO();thumb.save(small,format='WEBP',quality=82)
    if native and not avatar:
        display=data;extension=native
    else:
        output=io.BytesIO();image.save(output,format='WEBP',quality=95)
        display=output.getvalue();extension='webp'
    if len(display)>14_000_000 and not animated:
        # Large source files stay untouched. Convert the display copy at full dimensions.
        # Prefer lossless WebP; use the same high-quality conversion as HEIC if necessary.
        output=io.BytesIO();image.save(output,format='WEBP',lossless=True)
        if output.tell()>14_000_000:
            output=io.BytesIO();image.save(output,format='WEBP',quality=95)
        display=output.getvalue();extension='webp'
    if len(display)>14_000_000:raise ValueError('Image exceeds batch size')
    return {'data':base64.b64encode(display).decode(),'extension':extension,
            'thumb_data':base64.b64encode(small.getvalue()).decode(),'width':width,'height':height,
            'animated':animated,
            'first_frame':first_frame,'format':format_name}


def decode_local(path, keys):
    if path.suffix.lower() in ('.mp4','.mov','.m4v'):
        import av
        with av.open(str(path)) as container:
            if not container.streams.video:raise ValueError('No video stream')
            container.streams.video[0].codec_context.thread_count=1
            frame=next(container.decode(video=0),None)
            if frame is None:raise ValueError('No video frame')
            image=frame.to_image();image.thumbnail((720,720))
            output=io.BytesIO();image.save(output,format='JPEG',quality=85)
            picture=decode_picture(output.getvalue());picture['video_cover']=True
            return picture
    if path.stat().st_size>50_000_000:raise ValueError('Image too large')
    data=path.read_bytes()
    if data[:6]==b'\x07\x08V2\x08\x07':
        for key,xor in keys:
            try:return decode_picture(decrypt_dat_v2(data,key,xor))
            except Exception:pass
        raise ValueError('DAT unavailable')
    if data[:6]==b'\x07\x08V1\x08\x07':
        # V1 uses the fixed legacy key; XOR tail is still validated by the decoder.
        for xor in range(256):
            try:return decode_picture(decrypt_dat_v2(data[:2]+b'V2'+data[4:],b'cfcd208495d565ef',xor))
            except Exception:pass
        raise ValueError('DAT V1 unavailable')
    try:return decode_picture(data)
    except Exception:
        if path.suffix.lower()!='.dat':raise
    # Older DAT applies one byte XOR to the whole image. Verify by decoding, not magic alone.
    for prefix in (b'\xff\xd8\xff',b'\x89PNG',b'GIF8',b'RIFF'):
        xor=data[0]^prefix[0] if data else 0
        if bytes(b^xor for b in data[:len(prefix)])==prefix:
            try:return decode_picture(bytes(b^xor for b in data))
            except Exception:pass
    raise ValueError('Unsupported DAT')


def stream_visuals(request,emit,acknowledge):
    pids=[p['pid'] for p in main_processes()]
    roots=mapped_accounts(pids) if pids else []
    if len(roots)!=1:
        emit('end',dict(state='waiting',message='等待当前微信账号登录',scanned=0,unavailable=0));return
    root=roots[0];account=root.name;known=request.get('visual_manifest',{})
    if not isinstance(known,dict):raise CollectorError('INVALID_REQUEST','图片缓存清单无效')
    emit('status',dict(state='reading',message='正在恢复头像和图片，已恢复内容可直接查看',scanned=0,unavailable=0))
    from .stickers import repair_sticker_metadata
    repair_sticker_metadata(request,account,emit,acknowledge)
    paths=[p for p in (root/'db_storage').rglob('*.db') if p.name in ('contact.db','head_image.db')]
    keys,_=discover_wcdb_keys(pids[0],paths)
    connections={p.name:read_database(p,keys[p]) for p in paths if p in keys}
    missing_sources=2-len(connections)
    restored=0;failed=0;skipped=0;unrecognized=0
    def deliver(event,value):acknowledge(emit(event,value))
    def asset(locator,signature,picture=None,error=None,unknown_cache=False,retry_after=None):
        nonlocal restored,failed,unrecognized
        item={'key':visual_key(account,locator),'account_id':account,'locator':locator,'signature':signature,
              'status':'ready' if picture else 'unavailable','thumbnail':'_t.' in Path(locator).name}
        if picture:item.update(picture);restored+=1
        else:
            item['message']=error or '本机图片暂无法解码'
            item['failure_kind']='unrecognized_cache' if unknown_cache else 'decode'
            if unknown_cache:unrecognized+=1
            else:failed+=1
        if retry_after:
            item['failure_kind']='sticker_source'
            item['retry_after']=retry_after
        deliver('visual',item)
    try:
        contact=connections.get('contact.db');heads=connections.get('head_image.db');remote={};local_heads=set()
        if contact:
            business={r[0] for r in contact.execute('SELECT username FROM biz_info')}
            batch=[]
            targets=set(request.get('visual_targets',[]))
            for row in contact.execute('SELECT username,remark,nick_name,big_head_url,small_head_url FROM contact'):
                username=row[0]
                if username in targets and (row[3] or row[4]):remote[username]=row[3] or row[4]
                category='group' if username.endswith('@chatroom') else 'official' if username in business or username.startswith('gh_') else 'system' if username in ('filehelper','fmessage','weixin','newsapp') else 'private'
                batch.append({'username':username,'name':content_text(row[1] or row[2] or username)[:256],'remark':content_text(row[1])[:256],
                              'category':category,'avatar_key':visual_key(account,'avatar/'+username)})
                if len(batch)>=200:deliver('profiles',{'account_id':account,'profiles':batch});batch=[]
            if batch:deliver('profiles',{'account_id':account,'profiles':batch})
            from .room_members import room_members
            batch=[]
            for member in room_members(contact):
                batch.append(member)
                if len(batch)>=200:deliver('profiles',{'account_id':account,'profiles':batch});batch=[]
            if batch:deliver('profiles',{'account_id':account,'profiles':batch})
        if heads:
            for row in heads.execute('SELECT username,image_buffer FROM head_image'):
                data=row[1];locator='avatar/'+row[0]
                signature=hashlib.sha256(data).hexdigest() if isinstance(data,bytes) else 'empty'
                if known.get(visual_key(account,locator))==signature:
                    local_heads.add(row[0]);skipped+=1;continue
                try:picture=decode_picture(data,avatar=True)
                except Exception:asset(locator,signature,error='本机头像不可解码');continue
                local_heads.add(row[0])
                asset(locator,signature,picture)
        from concurrent.futures import ThreadPoolExecutor,as_completed
        pending={}
        with ThreadPoolExecutor(max_workers=4) as pool:
            for username,url in remote.items():
                if username in local_heads:continue
                locator='avatar/'+username;signature=hashlib.sha256(str(url).encode()).hexdigest()
                if known.get(visual_key(account,locator))==signature:skipped+=1;continue
                try:avatar_url(url)
                except Exception:continue
                pending[pool.submit(fetch_avatar,url)]=(locator,signature)
            for index,future in enumerate(as_completed(pending)):
                locator,signature=pending[future]
                try:picture=future.result()
                except Exception:asset(locator,signature,error='微信头像地址已失效或暂不可达');continue
                asset(locator,signature,picture)
                if index%20==0:emit('status',dict(state='reading',message=f'正在补齐头像 · {restored} 项已恢复',scanned=restored,unavailable=failed))
        emit('status',dict(state='reading',message=f'头像已恢复，正在整理图片 · {restored} 项',scanned=restored,unavailable=failed))
        from .stickers import restore_stickers
        restore_stickers(request,root,known,asset,emit)
        image_keys=None
        candidates=[]
        for directory in ('msg','cache','resource'):
            start=root/directory
            if start.is_dir():
                candidates.extend(p for p in start.rglob('*') if p.is_file() and p.suffix.lower() in ('.dat','.jpg','.jpeg','.png','.gif','.webp','.heic','.mp4','.mov','.m4v',''))
        candidates.sort(key=lambda p:('_t.' not in p.name,-p.stat().st_mtime))
        for index,path in enumerate(candidates):
            if not path.resolve().is_relative_to(root.resolve()):continue
            locator=path.relative_to(root).as_posix();stat=path.stat();signature=f'{stat.st_size}:{stat.st_mtime_ns}'
            if known.get(visual_key(account,locator))==signature:skipped+=1;continue
            if known.get(visual_key(account,locator))=='unrecognized-v1:'+signature:unrecognized+=1;continue
            if image_keys is None:image_keys,_=discover_image_config(pids[0],account)
            try:picture=decode_local(path,image_keys)
            except Exception:
                asset(locator,signature,error='该缓存格式尚未识别' if not path.suffix else '该本机图片暂无法解码',unknown_cache=not path.suffix);continue
            asset(locator,signature,picture)
            if index%40==0:emit('status',dict(state='reading',message=f'正在恢复图片 · {restored} 项可查看',scanned=restored,unavailable=failed))
    finally:
        for connection in connections.values():connection.close()
    emit('end',dict(state='partial' if failed or missing_sources or unrecognized else 'synced',message=f'图片与头像已整理 · {restored} 项已恢复，{skipped} 项已缓存，{failed} 项暂不可读'+(f'，{unrecognized} 项缓存格式未识别' if unrecognized else '')+(f'，{missing_sources} 个头像或联系人库未能读取' if missing_sources else ''),scanned=restored,unavailable=failed+missing_sources+unrecognized))
