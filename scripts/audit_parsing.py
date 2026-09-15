"""Read-only parsing audit. Output aggregates, never messages, identities or source URLs."""
import collections, json, os, sqlite3, sys
from contextlib import closing
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'collector'))
from lookwechat_collector.live_keys import main_processes
from lookwechat_collector.windows_accounts import mapped_accounts

roots=mapped_accounts([p['pid'] for p in main_processes()])
active={root.name:root.resolve() for root in roots}
report={'active_accounts':len(active),'scope':'committed_local_library','kinds':{},'origins':{},'raw_chat_types':{},'app_subtypes':{}}
counts=collections.defaultdict(collections.Counter);origins=collections.Counter();types=collections.Counter();subtypes=collections.Counter()
video_files=set();path_cache={};parse=collections.Counter();profile_ids=set();sender_ids=set();conversations=set()
db=Path(os.environ['APPDATA'])/'local.lookwechat.desktop/lookwechat.sqlite3'
with closing(sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)) as c:
    c.execute('PRAGMA query_only=ON');c.execute('BEGIN')
    profiles={(a,u):(name,category) for a,u,name,category in c.execute('SELECT account_id,username,name,category FROM profiles')}
    visuals={}
    for a,loc,payload in c.execute("SELECT account_id,locator,payload FROM visuals WHERE status='ready'"):
        v=json.loads(payload)
        if v.get('preview_path') and Path(v['preview_path']).is_file():visuals[a,loc]=v
    for account,conversation,payload in c.execute("SELECT account_id,conversation_id,payload FROM records WHERE source='wechat'"):
        if active and account not in active:continue
        r=json.loads(payload);d=r.get('details') or {};raw=d.get('raw') or {};origin=d.get('origin','chat');kind='sticker' if d.get('message_type')=='sticker' else r['kind'];count=counts[kind]
        count['records']+=1;origins[origin]+=1
        sender=d.get('sender_id') or raw.get('_sender') or ''
        if sender:sender_ids.add((account,sender))
        if origin=='chat':
            conversations.add((account,conversation))
            local=int(raw.get('local_type') or 0);types[str(local&0xffffffff)]+=1
            if local&0xffffffff==49:subtypes[str(local>>32)]+=1
        parse['unsupported_body']+=d.get('parse_status')=='unsupported'
        parse['unknown_time']+=d.get('timestamp_known') is False
        parse['replacement_character']+='\ufffd' in r.get('text','')
        attachments=d.get('attachments') or [];count['with_attachment']+=bool(attachments)
        locators=[x['locator'] for x in attachments if isinstance(x.get('locator'),str)]
        if d.get('sticker_md5'):locators.append('sticker/'+d['sticker_md5'])
        ready=[visuals[account,loc] for loc in locators if (account,loc) in visuals]
        count['viewable_image']+=bool(ready)
        count['animated']+=any(v.get('animated') for v in ready)
        count['only_thumbnail']+=bool(ready) and all(v.get('thumbnail') for v in ready)
        count['first_frame_only']+=bool(ready) and all(v.get('first_frame') for v in ready)
        if kind in ('video','audio','file') and account in active:
            found=[]
            for loc in locators:
                key=(account,loc)
                if key not in path_cache:
                    p=(active[account]/loc).resolve()
                    path_cache[key]=p if p.is_relative_to(active[account]) and p.is_file() else None
                if path_cache[key]:found.append(path_cache[key])
            count['attachment_exists']+=bool(found)
            media=[p for p in found if p.suffix.lower() in ('.mp4','.mov','.m4v','.webm','.mkv','.avi')]
            if kind=='video':
                count['video_file_exists']+=bool(media);count['nonvideo_attachment_only']+=bool(found) and not media
                video_files.update(media)
    categories=collections.Counter(profiles.get(key,('','unknown'))[1] for key in conversations)
    report['identity']={'conversations':len(conversations),'conversation_categories':dict(categories),'senders':len(sender_ids),
        'senders_with_name':sum(key in profiles and profiles[key][0]!=key[1] for key in sender_ids),
        'senders_with_avatar':sum((a,'avatar/'+u) in visuals for a,u in sender_ids),
        'conversations_with_avatar':sum((a,'avatar/'+u) in visuals for a,u in conversations)}
report.update(kinds={k:dict(v) for k,v in counts.items()},origins=dict(origins),raw_chat_types=dict(types),app_subtypes=dict(subtypes),parse=dict(parse))
report['local_video_probe']={'linked_unique_files':len(video_files),'checked':0,'container_with_video_stream':0,'decoded_first_frame':0,'failures':0,'codecs':{}}
codecs=collections.Counter()
import av
for path in sorted(video_files)[:12]:
    probe=report['local_video_probe'];probe['checked']+=1
    try:
        with av.open(str(path)) as container:
            if container.streams.video:
                stream=container.streams.video[0];stream.codec_context.thread_count=1
                probe['container_with_video_stream']+=1;codecs[stream.codec_context.name]+=1
                probe['decoded_first_frame']+=next(container.decode(video=0),None) is not None
    except Exception:probe['failures']+=1
report['local_video_probe']['codecs']=dict(codecs)
output=Path('artifacts/parsing-audit-20260913.json');output.parent.mkdir(exist_ok=True)
output.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=True),flush=True)
