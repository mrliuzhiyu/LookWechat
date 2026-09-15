"""Prewarm committed voice messages, with no database or cache writes in Python."""
import base64,hashlib,json,sqlite3,time
from contextlib import closing
from pathlib import Path
from .playback import voice_blob,decode_voice
from .live_keys import main_processes,discover_wcdb_keys
from .windows_accounts import mapped_accounts
from .live_import import read_database

def stream_audio(request,emit,acknowledge):
    pids=[p['pid'] for p in main_processes()];roots=mapped_accounts(pids)
    if len(roots)!=1 or not request.get('library_path'):
        emit('end',dict(state='waiting',message='等待当前账号的语音来源',scanned=0,unavailable=0));return
    root=roots[0];library=Path(request['library_path']).resolve();pending=[];cached=0
    with closing(sqlite3.connect(library.as_uri()+'?mode=ro',uri=True)) as c:
        c.execute('PRAGMA query_only=ON')
        for identity,payload in c.execute("SELECT id,payload FROM records WHERE source='wechat' AND account_id=? AND kind='audio' ORDER BY occurred_at DESC",(root.name,)):
            key='media-v1-'+hashlib.sha256((identity+':[]').encode()).hexdigest()
            path=library.parent/'assets'/(key+'.wav');manifest=library.parent/'assets'/(key+'.json')
            try:
                meta=json.loads(manifest.read_text(encoding='utf-8'))
                if path.is_file() and path.stat().st_size==meta['size'] and meta['size']>0:cached+=1;continue
            except (OSError,ValueError,KeyError,TypeError):pass
            pending.append((identity,json.loads(payload)))
    if not pending:
        emit('end',dict(state='synced',message=f'语音已缓存 · {cached} 条',scanned=0,unavailable=0));return
    emit('status',dict(state='reading',message='正在缓存语音，聊天可继续查看',scanned=0,unavailable=0))
    paths=list((root/'db_storage').rglob('media_*.db'));keys,_=discover_wcdb_keys(pids[0],paths)
    connections=[read_database(p,keys[p]) for p in paths if p in keys]
    restored=0;missing=0;failed=0;started=time.monotonic();last=started
    try:
        for identity,row in pending:
            if time.monotonic()-started>75:break
            raw=row.get('details',{}).get('raw',{});data=None
            for c in connections:
                data=voice_blob(c,row['conversation_id'],raw.get('server_id'),raw.get('local_id'),raw.get('create_time'))
                if data:break
            if not data:missing+=1;continue
            try:
                media,meta=decode_voice(data);decoded=media.read(12_000_001);media.close()
                if len(decoded)>12_000_000:raise ValueError('Voice exceeds batch size')
            except Exception:failed+=1;continue
            acknowledge(emit('audio',dict(record_id=identity,account_id=root.name,**meta,data=base64.b64encode(decoded).decode('ascii'))))
            restored+=1
            if time.monotonic()-last>3:
                emit('status',dict(state='reading',message=f'语音已缓存 · {cached+restored} 条',scanned=restored,unavailable=missing+failed));last=time.monotonic()
    finally:
        for c in connections:c.close()
    emit('end',dict(state='partial' if missing+failed else 'synced',message=f'语音已缓存 · {cached+restored} 条，{missing} 条本机缺失，{failed} 条解码失败',scanned=restored,unavailable=missing+failed))
