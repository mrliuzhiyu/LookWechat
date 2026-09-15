"""Near-real-time local message tail. No source writes, disk keys or media scans."""
from collections import OrderedDict
import hashlib
import json
from pathlib import Path
import re
import time

from .live_import import main_processes, discover_wcdb_keys, read_database, normalize_live
from .windows_accounts import mapped_accounts as active_accounts
from .records import CollectorError
from .sqlcipher import PageCache


def signature(path):
    result=[]
    for suffix in ('', '-wal', '-shm'):
        try:
            stat=Path(str(path)+suffix).stat()
            result.append((stat.st_size,stat.st_mtime_ns))
        except FileNotFoundError:
            result.append(None)
    return tuple(result)


def new_batches(connection, filename, account, cursors):
    ids={r[0]:r[1] for r in connection.execute('SELECT rowid,user_name FROM Name2Id')}
    conversations={'Msg_'+hashlib.md5(name.encode()).hexdigest():name for name in ids.values()}
    tables=[r[0] for r in connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'Msg_*'")]
    for table in tables:
        if not re.fullmatch(r'Msg_[0-9a-fA-F]{32}',table):continue
        stream=filename+':'+table
        position=int(cursors.get(account+'|'+stream,0))
        rows=connection.execute(f'SELECT * FROM "{table}" WHERE local_id>? ORDER BY local_id',(position,))
        records=[];size=0;last=position
        for item in rows:
            row=dict(item);row['_sender']=ids.get(row.get('real_sender_id'),'')
            record=normalize_live(row,conversations.get(table,table),{})
            encoded=len(json.dumps(record,ensure_ascii=False).encode())
            if encoded>12_000_000:raise CollectorError('RECORD_TOO_LARGE','有原始消息超过单批上限，进度未跳过该消息')
            if records and (len(records)>=200 or size+encoded>12_000_000):
                yield dict(schema_version=1,source='wechat',account_id=account,stream_id=stream,cursor=last,records=records)
                records=[];size=0
            records.append(record);size+=encoded;last=max(last,int(row['local_id']))
        if records:yield dict(schema_version=1,source='wechat',account_id=account,stream_id=stream,cursor=last,records=records)


def stream_watch(request,emit,acknowledge):
    processes=main_processes();pids=[p['pid'] for p in processes]
    roots=active_accounts(pids) if pids else []
    if len(roots)!=1:
        emit('end',dict(state='waiting',message='登录微信后自动跟进新消息',scanned=0,unavailable=0));return
    root=roots[0];account=root.name
    def message_paths():
        return sorted(p for p in (root/'db_storage').rglob('*.db') if re.fullmatch(r'(?:biz_)?message_\d+\.db',p.name))
    paths=message_paths()
    emit('status',dict(state='connecting',message='正在连接消息更新',scanned=0,unavailable=0))
    keys,_=discover_wcdb_keys(pids[0],paths)
    if not keys:raise CollectorError('KEY_UNAVAILABLE','消息更新连接暂未完成，将自动重试')
    cursors=dict(request.get('cursors',{}));seen={};caches=OrderedDict();failures={};scanned=0;cycles=0
    # Optional bounded duration is used by read-only acceptance, never to skip records.
    deadline=time.monotonic()+min(max(int(request.get('duration_seconds',3600)),2),3600)
    while time.monotonic()<deadline:
        started=time.monotonic()
        # Live database mappings verify ownership each cycle without Restart
        # Manager's expensive registration or cached account assumptions.
        if active_accounts(pids)!=roots:
            emit('end',dict(state='waiting',message='微信账号状态已变化，正在重新确认',scanned=scanned,unavailable=0));return
        current_paths=message_paths()
        if current_paths!=paths:
            # New shards need authenticated keys; restart this short-lived key scope.
            emit('end',dict(state='reconnecting',message='正在连接新增的聊天数据',scanned=scanned,unavailable=0));return
        unavailable=0
        for path in sorted(paths,key=lambda p:signature(p)[1] is None):
            before=signature(path)
            if seen.get(path)==before:continue
            if path not in keys:
                unavailable+=1;continue
            if path not in caches:
                if len(caches)>=2:caches.popitem(last=False)
                caches[path]=PageCache()
            caches.move_to_end(path)
            observed_at_ms=round(time.time()*1000)
            try:
                connection=read_database(path,keys[path],caches[path])
            except (ValueError,OSError):
                failures[path]=failures.get(path,0)+1
                if failures[path]>=3:
                    emit('end',dict(state='reconnecting',message='消息库状态变化，正在重新确认',scanned=scanned,unavailable=1));return
                unavailable+=1;continue
            failures[path]=0
            try:
                for batch in new_batches(connection,path.name,account,cursors):
                    batch['observed_at_ms']=observed_at_ms
                    acknowledge(emit('batch',batch))
                    cursors[account+'|'+batch['stream_id']]=batch['cursor']
                    scanned+=len(batch['records'])
            finally:connection.close()
            # A source modified while being read is revisited in the next cycle.
            if before==signature(path):seen[path]=before
        cycles+=1
        emit('status',dict(state='watching' if not unavailable else 'partial',message='正在跟进新消息',scanned=scanned,unavailable=unavailable,cycles=cycles,cycle_ms=round((time.monotonic()-started)*1000)))
        if unavailable and cycles>=15:
            emit('end',dict(state='reconnecting',message='正在重试未读取的消息库',scanned=scanned,unavailable=unavailable));return
        time.sleep(max(0.2,2-(time.monotonic()-started)))
    emit('end',dict(state='reconnecting',message='正在刷新消息连接',scanned=scanned,unavailable=0))
