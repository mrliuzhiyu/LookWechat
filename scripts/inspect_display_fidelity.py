"""Read-only aggregate diagnosis; never print messages, identities or key material."""
import json,os,sqlite3,sys,re
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'collector'))
from lookwechat_collector.live_keys import main_processes,discover_wcdb_keys
from lookwechat_collector.windows_accounts import mapped_accounts
from lookwechat_collector.live_import import read_database

db=Path(os.environ['APPDATA'])/'local.lookwechat.desktop/lookwechat.sqlite3'
report={'messages':0,'verified_prefix':0,'replacement_char':0,'stickers':0,'sticker_attached':0,'sticker_ready':0,'sticker_animated':0}
with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as c:
    visuals={(account,locator):json.loads(payload) for account,locator,payload in c.execute("SELECT account_id,locator,payload FROM visuals WHERE status='ready'")}
    for body,payload,conversation,account in c.execute("SELECT body,payload,conversation_id,account_id FROM records WHERE source='wechat'"):
        record=json.loads(payload);d=record.get('details') or {};sender=d.get('sender_id') or (d.get('raw') or {}).get('_sender') or ''
        report['messages']+=1;report['replacement_char']+=int('\ufffd' in body)
        report['verified_prefix']+=int(bool(sender) and conversation.endswith('@chatroom') and body.startswith(sender+':\n'))
        if d.get('message_type')=='sticker':
            report['stickers']+=1;attachments=d.get('attachments') or [];report['sticker_attached']+=int(bool(attachments))
            ready=False;animated=False
            if d.get('sticker_md5'):attachments=[*attachments,{'locator':'sticker/'+d['sticker_md5']}]
            for item in attachments:
                v=visuals.get((account,item['locator']))
                if v:ready=True;animated|=bool(v.get('animated'))
            report['sticker_ready']+=int(ready);report['sticker_animated']+=int(animated)
print(json.dumps(report),flush=True)
pids=[p['pid'] for p in main_processes()];roots=mapped_accounts(pids)
if len(roots)!=1:raise RuntimeError('Active account unavailable')
root=roots[0]
print(json.dumps({'directories':[p.name for p in root.iterdir() if p.is_dir()]}),flush=True)
configs=[p for p in root.rglob('*') if p.is_file() and p.suffix in ('.xml','.json') and ('emoji' in p.name.lower() or 'smiley' in p.name.lower())]
print(json.dumps({'emoji_configs':[p.name for p in configs]}),flush=True)
paths=[p for p in (root/'db_storage').rglob('*.db') if p.name=='contact.db']
keys,_=discover_wcdb_keys(pids[0],paths)
for path in paths:
    if path not in keys:continue
    c=read_database(path,keys[path]);tables=[r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")]
    for name in tables:
        if 'room' in name or 'member' in name:
            if re.fullmatch(r'[a-zA-Z_0-9]+',name):print(json.dumps({'table':name,'columns':[r[1] for r in c.execute(f'PRAGMA table_info({name})')]}),flush=True)
    c.close()
