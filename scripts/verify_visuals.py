"""Read-only local acceptance counts; no message text, account IDs or resource paths in output."""
import collections
import json
import os
import sqlite3
from pathlib import Path, PurePosixPath
import re

database=Path(os.environ['APPDATA'])/'local.lookwechat.desktop'/'lookwechat.sqlite3'
connection=sqlite3.connect(database.as_uri()+'?mode=ro',uri=True)
visuals={(account,locator):json.loads(payload) for account,locator,payload in connection.execute('SELECT account_id,locator,payload FROM visuals')}
heads={(account,locator[7:]) for (account,locator),v in visuals.items() if locator.startswith('avatar/') and v['status']=='ready'}
conversations=connection.execute("SELECT DISTINCT account_id,conversation_id FROM record_index WHERE origin='chat' AND source='wechat'").fetchall()
def stem(locator):return re.sub('_[th]$','',PurePosixPath(locator).stem).lower()
full={(a,stem(l)) for (a,l),v in visuals.items() if v['status']=='ready' and not v.get('thumbnail') and not l.startswith('avatar/')}
images=collections.Counter()
for account,payload in connection.execute("SELECT account_id,payload FROM records WHERE kind='image' AND source='wechat'"):
    attachments=json.loads(payload).get('details',{}).get('attachments',[])
    ready=[visuals[account,x['locator']] for x in attachments if (account,x['locator']) in visuals and visuals[account,x['locator']]['status']=='ready']
    images['total']+=1;images['linked']+=bool(attachments);images['viewable']+=bool(ready)
    only_thumbnail=bool(ready) and all(v.get('thumbnail') for v in ready)
    images['only_thumbnail']+=only_thumbnail
    images['full_same_identity_not_attached']+=only_thumbnail and any((account,stem(x['locator'])) in full for x in attachments)
    images['firstframe_only']+=bool(ready) and all(v.get('first_frame') or v.get('thumbnail') for v in ready)
report={
    'records':connection.execute("SELECT count(*) FROM records WHERE source='wechat'").fetchone()[0],
    'chat_conversations':len(conversations),'conversation_avatars':sum(c in heads for c in conversations),
    'avatars':len(heads),'ready_visuals':sum(v['status']=='ready' for v in visuals.values()),
    'failed_images':sum(v['status']=='unavailable' and v.get('failure_kind')!='unrecognized_cache' for v in visuals.values()),
    'unrecognized_cache':sum(v.get('failure_kind')=='unrecognized_cache' for v in visuals.values()),
    'formats':dict(collections.Counter(v.get('format') for v in visuals.values() if v['status']=='ready')),
    'image_messages':dict(images),
    'categories':connection.execute("SELECT coalesce(p.category,'unknown'),count(*) FROM (SELECT DISTINCT account_id,conversation_id FROM record_index WHERE origin='chat' AND source='wechat') r LEFT JOIN profiles p ON p.account_id=r.account_id AND p.username=r.conversation_id GROUP BY p.category").fetchall(),
}
connection.close()
destination=Path('artifacts/live-read/visual-summary.json');destination.parent.mkdir(parents=True,exist_ok=True)
destination.write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report))
