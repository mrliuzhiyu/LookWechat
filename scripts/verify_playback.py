"""Read-only real media acceptance; output only aggregate facts, never content or identity."""
import base64,collections,json,os,sqlite3,sys,time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'collector'))
from lookwechat_collector.live_keys import main_processes,discover_wcdb_keys
from lookwechat_collector.windows_accounts import mapped_accounts
from lookwechat_collector.live_import import read_database,content_text,normalize_live
from lookwechat_collector.playback import voice_blob,decode_voice,prepare_video
import av

pids=[p['pid'] for p in main_processes()];roots=mapped_accounts(pids)
assert len(roots)==1,'Current account unavailable'
root=roots[0];report={'active_accounts':1,'voice':{},'video':[],'rich':{}}
db=Path(os.environ['APPDATA'])/'local.lookwechat.desktop/lookwechat.sqlite3'
connection=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True);connection.execute('PRAGMA query_only=ON')
rows=[json.loads(r[0]) for r in connection.execute("SELECT payload FROM records WHERE source='wechat' AND account_id=? AND kind='audio'",(root.name,))]
paths=list((root/'db_storage').rglob('media_*.db'));keys,_=discover_wcdb_keys(pids[0],paths)
voice_connections=[read_database(path,keys[path]) for path in paths if path in keys]
available=0;decoded=0
for row in rows:
    raw=row['details']['raw'];data=None
    for c in voice_connections:
        data=voice_blob(c,row['conversation_id'],raw.get('server_id'),raw.get('local_id'),raw.get('create_time'))
        if data: break
    if data:
        available+=1
        if decoded<3:
            media,meta=decode_voice(data)
            with av.open(media) as c: assert sum(1 for _ in c.decode(audio=0))>0
            decoded+=1;media.close()
report['voice']={'records':len(rows),'located':available,'fully_decoded_samples':decoded,'readable_databases':len(voice_connections)}
for c in voice_connections:c.close()
print(json.dumps({'voice':report['voice']}),flush=True)
seen=set()
for directory in ('msg','cache','resource'):
    for path in (root/directory).rglob('*.mp4'):
        if not path.resolve().is_relative_to(root.resolve()):continue
        try:
            with av.open(str(path)) as source:
                if not source.streams.video: continue
                codec=source.streams.video[0].codec_context.name
                if codec in seen:continue
                original_duration=float(source.duration or 0)/av.time_base
                source_audio=bool(source.streams.audio)
            started=time.monotonic();media,meta=prepare_video(path)
            with av.open(media) as c:
                codecs=[s.codec_context.name for s in c.streams]
                frames=collections.Counter(type(f).__name__ for f in c.decode())
                c.seek(0)
                assert next(c.decode(video=0),None) is not None
            assert frames['VideoFrame']>0
            assert not source_audio or frames['AudioFrame']>0
            media.close();seen.add(codec)
            report['video'].append(dict(source_codec=codec,output_codecs=codecs,transcoded=meta['transcoded'],source_duration=round(original_duration,2),frames=dict(frames),prepare_and_decode_seconds=round(time.monotonic()-started,2)))
            print(json.dumps({'video':report['video'][-1]}),flush=True)
        except Exception as e:
            print(json.dumps({'failure':type(e).__name__,'phase':'video'}),flush=True);raise RuntimeError('Video acceptance failed') from None
        if len(seen)>=2:break
    if len(seen)>=2:break
types=collections.Counter();children=collections.Counter();unknown=0
for payload, in connection.execute("SELECT payload FROM records WHERE source='wechat' AND account_id=? AND (json_extract(payload,'$.details.raw.local_type') & 4294967295) IN (49,48,42,10000)",(root.name,)):
    row=json.loads(payload);raw=dict(row['details']['raw'])
    for k,v in list(raw.items()):
        if isinstance(v,dict) and 'base64' in v:raw[k]=base64.b64decode(v['base64'])
    parsed=normalize_live(raw,row['conversation_id'],{})
    rich=parsed['details'].get('rich')
    if rich:
        types[rich['type']]+=1
        if rich['type']=='forward':
            children.update(x['kind'] for x in rich.get('items',[]))
    else:unknown+=1
report['rich']={'types':dict(types),'forward_child_types':dict(children),'other':unknown}
connection.close()
Path('artifacts/playback-acceptance-20260913.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report),flush=True)
