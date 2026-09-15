"""Read-only live adapters. Raw rows are retained; only Rust persists the batches."""
import base64
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sqlite3

from defusedxml import ElementTree as ET
from .live_keys import main_processes, discover_wcdb_keys
from .windows_accounts import mapped_accounts
from .snapshot import read_stable_snapshot
from .sqlcipher import decrypt_snapshot
from .records import CollectorError


def raw_value(value):
    if isinstance(value, bytes):
        return {'base64': base64.b64encode(value).decode('ascii')}
    if isinstance(value, int):
        return str(value)  # Preserve source 64-bit integers through JavaScript.
    return value


def content_text(value):
    if value is None:
        return ''
    if isinstance(value, bytes):
        if value.startswith(b'\x28\xb5\x2f\xfd'):
            import io, zstandard
            with zstandard.ZstdDecompressor().stream_reader(io.BytesIO(value)) as reader:
                value = reader.read(8_000_001)
            if len(value) > 8_000_000:
                raise ValueError('Content exceeds preview limit')
        return value.decode('utf-8', errors='replace').replace('\0', '')
    return str(value).replace('\0', '')


def xml_root(text):
    try:
        start = text.find('<')
        return ET.fromstring(text[start:]) if start >= 0 else None
    except Exception:
        return None


def first_text(root, *tags):
    if root is None:
        return ''
    for tag in tags:
        node = root.find('.//' + tag)
        if node is not None and node.text:
            return node.text.strip()
    return ''


def normalize_live(row, conversation, names, origin='chat'):
    raw = {k: raw_value(v) for k, v in row.items()}
    details = {'origin': origin, 'raw': raw, 'local_id': str(row.get('local_id', row.get('tid', ''))),
               'source_saved': origin == 'favorite', 'attachments': []}
    try:
        text = content_text(row.get('message_content', row.get('content', '')))
    except Exception:
        text = '正文暂无法解析，原始记录已保留'
        details['parse_status'] = 'unsupported'
    sender_id = str(row.get('_sender') or '')
    if sender_id and conversation.endswith('@chatroom'):
        for separator in (':\r\n', ':\n'):
            if text.startswith(sender_id + separator):
                text = text[len(sender_id + separator):]
                break
    details['sender_id'] = sender_id
    root = xml_root(text)
    local_type = int(row.get('local_type', row.get('type', 0)) or 0)
    kind = {1:'text', 3:'image', 34:'audio', 43:'video', 47:'image', 49:'other', 10000:'other'}.get(local_type & 0xffffffff, 'other')
    title, url = '', None
    if (local_type & 0xffffffff) == 49:
        subtype = str(local_type >> 32) if local_type >> 32 else first_text(root, 'type')
        kind = {'5':'link','6':'file','33':'link','36':'link','57':'text'}.get(subtype,'other')
        title = first_text(root, 'title')
        url = first_text(root, 'url') or None
        text = first_text(root, 'des', 'title') or text
    elif origin == 'favorite':
        kind = {1:'text',2:'image',3:'audio',4:'video',5:'link',8:'file',18:'other'}.get(local_type,'other')
        title = first_text(root, 'title', 'datatitle')
        text = first_text(root, 'desc', 'datadesc', 'title') or text
        url = first_text(root, 'link', 'url') or None
    elif origin == 'moments':
        text = first_text(root, 'contentDesc') or text
        kind = 'text'
        title = first_text(root, 'title')
    if url and (not url.startswith(('https://','http://')) or len(url)>4096 or any(ord(c)<32 for c in url)):
        url = None
    if kind == 'text' and re.fullmatch(r'https?://[^\s]+', text.strip()) and len(text)<4096:
        kind, url = 'link', text.strip()
    details['sender'] = names.get(sender_id, sender_id)
    labels = {'image':'图片','video':'视频','audio':'语音','file':'文件','other':'其他消息'}
    if local_type == 10000:
        title = '系统消息'
    if kind in ('image','video','audio'):
        title = labels[kind]
        text = '表情' if local_type == 47 else labels[kind]
    if local_type == 47:
        kind, title, text = 'other', '表情', '表情'
        details['message_type'] = 'sticker'
        emoji = root.find('.//emoji') if root is not None else None
        if emoji is not None and re.fullmatch('[0-9a-fA-F]{32}', emoji.get('md5', '')):
            details['sticker_md5'] = emoji.get('md5').lower()
    elif kind == 'other' and '<' in text:
        label = {19:'合并聊天',2000:'转账消息',2001:'红包消息',33:'小程序',36:'小程序',51:'视频号内容',62:'视频号内容'}.get(local_type >> 32, '其他消息')
        title = title or first_text(root, 'title') or label
        text = first_text(root, 'des') or '完整消息已保留，暂不支持内容预览'
    elif origin in ('favorite','moments') and '<' in text:
        text = '原始内容已保留，暂不支持完整预览'
    title = title or (text.strip().splitlines()[0] if text.strip() else labels.get(kind, '微信内容'))
    timestamp = row.get('create_time', row.get('update_time')) or first_text(root, 'createTime', 'createtime', 'sourcetime')
    try:
        occurred = datetime.fromtimestamp(int(timestamp), timezone.utc).isoformat()
        details['timestamp_known'] = True
    except Exception:
        occurred = '1970-01-01T00:00:00+00:00'
        details['timestamp_known'] = False
    result = dict(source_id=str(row.get('local_id',row.get('tid',row.get('server_id','')))),
                conversation_id=conversation, conversation_name=names.get(conversation, conversation)[:256],
                kind=kind, title=title[:512], text=text[:100000], url=url, occurred_at=occurred,
                saved=False, details=details)
    from .rich_messages import enrich
    enrich(result,root,local_type)
    return result


def read_database(path, key, cache=None):
    source, wal, _ = read_stable_snapshot(path)
    plain, _ = decrypt_snapshot(source, wal, key, cache)
    connection = sqlite3.connect(':memory:')
    def lossless_text(value):
        try: return value.decode('utf-8')
        except UnicodeDecodeError: return value
    connection.text_factory = lossless_text
    connection.deserialize(plain)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA query_only=ON')
    if [r[0] for r in connection.execute('PRAGMA quick_check')] != ['ok']:
        connection.close()
        raise CollectorError('INTEGRITY_FAILED', '微信数据校验未通过，本批未导入')
    return connection


class AssetIndex:
    def __init__(self, root, hardlink=None, resources=None):
        self.root = root.resolve()
        self.files = {}
        for directory in ('msg', 'cache', 'favorite','resource'):
            start = root / directory
            if start.is_dir():
                for path in start.rglob('*'):
                    if path.is_file():
                        self.files.setdefault(path.name.lower(), []).append(path)
        self.hash_names = {}
        if hardlink:
            for table in ('image_hardlink_info_v4','file_hardlink_info_v4','video_hardlink_info_v4'):
                try:
                    for row in hardlink.execute(f'SELECT md5,file_name FROM {table}'):
                        self.hash_names.setdefault(str(row[0]).lower(),set()).add(str(row[1]).lower())
                except sqlite3.Error:
                    pass
        self.resources = {}
        if resources:
            sql = 'SELECT c.user_name,r.message_local_id,r.packed_info,d.packed_info AS detail FROM MessageResourceInfo r JOIN ChatName2Id c ON c.rowid=r.chat_id LEFT JOIN MessageResourceDetail d ON d.message_id=r.message_id'
            for row in resources.execute(sql):
                blob = b' '.join(v if isinstance(v,bytes) else str(v or '').encode() for v in (row[2],row[3]))
                hashes = {m.decode().lower() for m in re.findall(rb'[0-9a-fA-F]{32}',blob)}
                self.resources.setdefault((row[0],str(row[1])),set()).update(hashes)

    def attach(self, record, original):
        rich=record['details'].get('rich') or {}
        if rich.get('type')=='forward':
            def attach_children(items):
                for child in items:
                    nested=dict(kind=child['kind'],title=child.get('title',''),conversation_id='',source_id='',details={})
                    self.attach(nested,' '.join(child.get('hashes',[])))
                    child['attachments']=nested['details'].get('attachments',[])
                    if child.get('items'): attach_children(child['items'])
            attach_children(rich.get('items',[]))
        if record['kind'] not in ('image','video','file','audio') and record['details'].get('message_type')!='sticker':
            return
        hashes = set(re.findall(r'(?<![a-fA-F0-9])[a-fA-F0-9]{32}(?![a-fA-F0-9])', original))
        hashes.update(self.resources.get((record['conversation_id'],record['source_id']),set()))
        names = set()
        extension=(rich.get('extension') or Path(record.get('title','')).suffix).lower().lstrip('.')
        for value in hashes:
            names.update(self.hash_names.get(value.lower(),set()))
            names.update(value.lower()+suffix for suffix in ('','.dat','_h.dat','_t.dat','.mp4','.jpg','.png','.gif','.webp'))
            if record['kind']=='file' and re.fullmatch(r'[a-z0-9]{1,12}',extension):
                names.add(value.lower()+'.'+extension)
        candidates = []
        for name in names:
            matches = self.files.get(name,[])
            # Repeated human-readable filenames are ambiguous; never guess a conversation.
            if len(matches)==1 or re.search(r'[0-9a-fA-F]{32}',name):
                candidates.extend(matches)
        # A title alone is never sufficient to associate a file with a message.
        candidates = list({p for p in candidates if p.resolve().is_relative_to(self.root)})
        if record['kind']=='video':
            # A cover is never a playable video or the message's primary attachment.
            covers=[p for p in candidates if p.suffix.lower() in ('.jpg','.png','.dat','.webp')]
            record['details']['video_covers']=[p.relative_to(self.root).as_posix() for p in covers[:4]]
            candidates=[p for p in candidates if p.suffix.lower() in ('.mp4','.mov','.m4v')]
        elif record['kind']=='audio':
            candidates=[p for p in candidates if p.suffix.lower() in ('.silk','.wav','.mp3','.amr','.m4a')]
        elif record['kind']=='file':
            extension=(record['details'].get('rich') or {}).get('extension','').lower().lstrip('.')
            if not extension: extension=Path(record.get('title','')).suffix.lower().lstrip('.')
            if extension: candidates=[p for p in candidates if p.suffix.lower()=='.'+extension]
        elif record['kind']=='image' or record['details'].get('message_type')=='sticker':
            candidates=[p for p in candidates if p.suffix.lower() in ('','.dat','.jpg','.jpeg','.png','.gif','.webp','.heic','.heif')]
        candidates.sort(key=lambda p: ('_t.' in p.name, '_h.' not in p.name, -p.stat().st_size))
        if not candidates:
            record['details']['attachment_status'] = 'missing'
            return
        # Preserve all variants, but expose one best available original for this message.
        record['details']['attachments'] = [dict(locator=p.relative_to(self.root).as_posix(),
            name=p.name, size=p.stat().st_size, variant='thumbnail' if '_t.' in p.name else 'original') for p in candidates[:24]]
        record['details']['asset_key'] = 'wechat-resource:' + candidates[0].relative_to(self.root).as_posix()
        record['details']['attachment_status'] = 'located'


def message_rows(connection, table, position):
    if not re.fullmatch(r'Msg_[0-9a-fA-F]{32}',table):
        raise CollectorError('INVALID_TABLE','消息表名无效')
    return connection.execute(f'SELECT * FROM "{table}" WHERE local_id>? OR (local_type & 4294967295) != 1 ORDER BY local_id', (max(0,position-20),))


def batches_for_account(root, pid, cursors, progress):
    paths = [p for p in (root/'db_storage').rglob('*.db') if p.name in ('contact.db','favorite.db','sns.db','hardlink.db','message_resource.db') or re.fullmatch(r'(?:biz_)?message_\d+\.db',p.name)]
    keys, report = discover_wcdb_keys(pid,paths)
    if not keys:
        raise CollectorError('KEY_UNAVAILABLE','尚未取得当前微信的可验证密钥，已导入内容仍可查看')
    account = root.name
    names = {'filehelper':'文件传输助手','favorite':'微信收藏'}
    connections = {}
    try:
        for path in paths:
            if path not in keys:
                progress('unavailable', '有数据库暂无法读取')
                continue
            try:
                connections[path.name] = read_database(path,keys[path])
            except (OSError,ValueError,sqlite3.Error,CollectorError):
                progress('unavailable','有数据库正在使用或未通过校验，将在后续重试')
                continue
            progress('reading', '正在核验本机数据库')
        contacts = connections.get('contact.db')
        if contacts:
            for r in contacts.execute('SELECT username,remark,nick_name FROM contact'):
                names[r[0]] = content_text(r[1] or r[2] or r[0])
        assets = AssetIndex(root, connections.get('hardlink.db'),connections.get('message_resource.db'))
        for filename, connection in connections.items():
            if re.fullmatch(r'(?:biz_)?message_\d+\.db',filename):
                ids = {r[0]:r[1] for r in connection.execute('SELECT rowid,user_name FROM Name2Id')}
                convs = {'Msg_'+hashlib.md5(name.encode()).hexdigest():name for name in ids.values()}
                tables = [r[0] for r in connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'Msg_*'")]
                for table in tables:
                    if not re.fullmatch(r'Msg_[0-9a-fA-F]{32}',table):continue
                    conversation = convs.get(table,table)
                    stream = filename+':'+table
                    position = int(cursors.get(account+'|'+stream,0))
                    # Refresh historical image identities as well: opening an old picture in WeChat
                    # can download its full-size variant long after its message cursor was committed.
                    rows = message_rows(connection,table,position)
                    records=[];size=0;last=position
                    for item in rows:
                        row=dict(item);row['_sender']=ids.get(row.get('real_sender_id'),'')
                        record=normalize_live(row,conversation,names)
                        try:original=content_text(row.get('message_content'))
                        except Exception:original=''
                        assets.attach(record,original)
                        encoded=len(json.dumps(record,ensure_ascii=False).encode())
                        if encoded>12_000_000:raise CollectorError('RECORD_TOO_LARGE','有原始消息超过单批上限，进度未跳过该消息')
                        if records and (len(records)>=400 or size+encoded>12_000_000):
                            yield dict(schema_version=1,source='wechat',account_id=account,stream_id=stream,cursor=last,records=records)
                            records=[];size=0
                        records.append(record);size+=encoded;last=max(last,int(row['local_id']))
                    if records:
                        yield dict(schema_version=1,source='wechat',account_id=account,stream_id=stream,cursor=last,records=records)
            elif filename in ('favorite.db','sns.db'):
                origin='favorite' if filename=='favorite.db' else 'moments'
                table='fav_db_item' if origin=='favorite' else 'SnsTimeLine'
                records=[]
                for item in connection.execute(f'SELECT * FROM {table}'):
                    row=dict(item)
                    conversation='favorite' if origin=='favorite' else str(row.get('user_name') or 'moments')
                    record=normalize_live(row,conversation,names,origin)
                    try:original=content_text(row.get('content'))
                    except Exception:original=''
                    assets.attach(record,original)
                    records.append(record)
                    if len(records)>=100:
                        yield dict(schema_version=1,source='wechat',account_id=account,stream_id=filename,records=records)
                        records=[]
                if records:yield dict(schema_version=1,source='wechat',account_id=account,stream_id=filename,records=records)
    finally:
        for connection in connections.values():connection.close()


def stream_live(request, emit, acknowledge):
    pids=[p['pid'] for p in main_processes()]
    if not pids:
        emit('end', dict(state='waiting',message='登录电脑微信后，内容会自动出现在这里',scanned=0,unavailable=0))
        return
    roots=mapped_accounts(pids)
    if len(roots)!=1:
        emit('end',dict(state='waiting',message='等待确认当前微信账号',scanned=0,unavailable=0))
        return
    scanned=0;unavailable=0
    def progress(kind,message):
        nonlocal unavailable
        unavailable+=kind=='unavailable'
        emit('status',dict(state='reading',message=message,scanned=scanned,unavailable=unavailable))
    emit('status',dict(state='reading',message='正在读取微信内容，可先查看已导入部分',scanned=0,unavailable=0))
    from .rich_messages import repair_display_metadata
    repair_display_metadata(request,roots[0],emit,acknowledge)
    for batch in batches_for_account(roots[0],pids[0],request.get('cursors',{}),progress):
        seq=emit('batch',batch)
        acknowledge(seq)
        scanned+=len(batch['records'])
    emit('end',dict(state='partial',message='本轮消息读取结束 · 部分附件与复合内容仍待核验',scanned=scanned,unavailable=unavailable))
