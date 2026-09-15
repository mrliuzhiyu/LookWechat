"""Verify bundled on-demand sticker decoding; print aggregate results only."""
import base64, json, os, sqlite3, subprocess, sys, time
from pathlib import Path
from contextlib import closing
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'collector'))
from lookwechat_collector.live_keys import main_processes
from lookwechat_collector.windows_accounts import mapped_accounts
from lookwechat_collector.stickers import sticker_metadata, verified_picture
from lookwechat_collector.live_import import content_text

roots=mapped_accounts([p['pid'] for p in main_processes()])
if len(roots)!=1:raise RuntimeError('Current account unavailable')
path=Path(os.environ['APPDATA'])/'local.lookwechat.desktop/lookwechat.sqlite3'
with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as c:
    payload=c.execute("SELECT payload FROM records WHERE source='wechat' AND account_id=? AND json_extract(payload,'$.details.message_type')='sticker' ORDER BY occurred_at DESC LIMIT 1",(roots[0].name,)).fetchone()[0]
content=json.loads(payload)['details']['raw']['message_content']
raw=base64.b64decode(content['base64']) if isinstance(content,dict) else content
item=sticker_metadata(content_text(raw))
request={'protocol_version':1,'id':'sticker-acceptance','method':'read_sticker','account_id':roots[0].name,'content':content}
start=time.monotonic()
result=subprocess.run(['src-tauri/binaries/lookwechat-collector-x86_64-pc-windows-msvc.exe'],input=json.dumps(request).encode()+b'\n',stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=60,creationflags=0x08000000)
response=json.loads(result.stdout)
if not response.get('ok'):
    print(json.dumps({'ready':False,'code':response.get('error',{}).get('code')}));sys.exit(1)
asset=response['result'];picture=verified_picture(base64.b64decode(asset['data']),item)
print(json.dumps({'bundled':True,'ready':True,'animated':picture['animated'],'format':picture['format'],'seconds':round(time.monotonic()-start,2)}))
