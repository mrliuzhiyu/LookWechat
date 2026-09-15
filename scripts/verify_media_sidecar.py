"""Exercise bundled media protocol with current-account sources; counts only."""
import base64,hashlib,json,os,queue,sqlite3,subprocess,sys,tempfile,threading,time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'collector'))
from lookwechat_collector.live_keys import main_processes
from lookwechat_collector.windows_accounts import mapped_accounts
import av
roots=mapped_accounts([p['pid'] for p in main_processes()]);assert len(roots)==1
root=roots[0];db=Path(os.environ['APPDATA'])/'local.lookwechat.desktop/lookwechat.sqlite3'
c=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)
cases=[]
for kind in ('audio','video'):
    rows=c.execute("SELECT payload FROM records WHERE source='wechat' AND account_id=? AND kind=? ORDER BY occurred_at DESC",(root.name,kind))
    for payload, in rows:
        row=json.loads(payload)
        if kind=='video' and not any((root/a['locator']).is_file() and a['locator'].lower().endswith('.mp4') for a in row['details'].get('attachments',[])):continue
        cases.append(row);break
c.close();report=[]
for row in cases:
    process=subprocess.Popen(['src-tauri/binaries/lookwechat-collector-x86_64-pc-windows-msvc.exe'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,creationflags=0x08000000)
    events=queue.Queue()
    def read():
        for line in process.stdout:events.put(line)
        events.put(None)
    threading.Thread(target=read,daemon=True).start()
    def send(value):process.stdin.write(json.dumps(value).encode()+b'\n');process.stdin.flush()
    start=time.monotonic();seq=0;size=0;digest=hashlib.sha256();meta=None
    send(dict(protocol_version=2,id='media-acceptance',method='prepare_media',account_id=root.name,conversation_id=row['conversation_id'],kind=row['kind'],raw=row['details']['raw'],locators=[a['locator'] for a in row['details'].get('attachments',[])]))
    try:
        with tempfile.TemporaryFile() as file:
            while True:
                line=events.get(timeout=180);assert line,'Media process ended early'
                event=json.loads(line);seq+=1
                assert event['protocol_version']==2 and event['id']=='media-acceptance' and event['seq']==seq
                name=event['event'];value=event['result']
                if name=='error':raise RuntimeError('Bundled media recovery failed: '+value.get('code','unknown'))
                if name=='status':continue
                if name=='media_start':meta=value
                elif name=='media_chunk':
                    data=base64.b64decode(value['data'],validate=True);file.write(data);digest.update(data);size+=len(data)
                elif name=='end':
                    assert value['size']==size and value['sha256']==digest.hexdigest();break
                else:raise RuntimeError('Unexpected media protocol event')
                send(dict(protocol_version=2,id='media-acceptance',seq=seq,ok=True))
            process.stdin.close();assert process.wait(timeout=10)==0
            file.seek(0)
            with av.open(file) as media:
                frames=sum(1 for _ in media.decode())
                assert frames>0
            report.append(dict(kind=row['kind'],bundled=True,verified_bytes=size,decoded_frames=frames,transcoded=meta['transcoded'],seconds=round(time.monotonic()-start,2)))
            print(json.dumps(report[-1]),flush=True)
    finally:
        if process.poll() is None:process.terminate();process.wait(timeout=10)
Path('artifacts/media-sidecar-20260913.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
