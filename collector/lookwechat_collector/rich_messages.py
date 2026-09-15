"""Bounded, inert display structures. No source XML/HTML is executed."""
import re
from defusedxml import ElementTree as ET

VERSION=1
LIMIT=200

def parse_xml(text):
    if not isinstance(text,str) or len(text)>8_000_000: return None
    try: return ET.fromstring(text[text.index('<'):])
    except Exception: return None

def field(node,path,limit=10000):
    if node is None: return ''
    return (node.findtext(path) or '')[:limit].strip()

def safe_url(value):
    from urllib.parse import urlsplit
    try:
        url=urlsplit(value)
        return value if url.scheme in ('https','http') and url.hostname and not url.username and len(value)<=4096 and not any(ord(c)<32 for c in value) else ''
    except ValueError: return ''

def number(value,scale=1):
    try: return max(0,min(float(value)/scale,86400))
    except (ValueError,TypeError): return 0

def forward_items(root,depth=0):
    if root is None: return [],False
    if depth>3: return [],True
    nodes=root.findall('.//datalist/dataitem')
    if not nodes: nodes=root.findall('.//dataitem')
    items=[]
    for node in nodes[:LIMIT]:
        kind={'1':'text','2':'image','3':'audio','4':'video','5':'link','6':'location','7':'audio','8':'file','17':'forward','19':'forward'}.get(node.get('datatype',''),'other')
        item=dict(kind=kind,sender=field(node,'sourcename',256) or field(node,'dataitemsource/realchatname',256),
            time=field(node,'sourcetime',64),title=field(node,'datatitle',512),text=field(node,'datadesc'),
            url=safe_url(field(node,'weburlitem/link')),duration=number(field(node,'duration')))
        # Data IDs and hashes associate child assets independently from the parent.
        item['hashes']=list(dict.fromkeys(v.lower() for v in [field(node,'fullmd5'),field(node,'thumbfullmd5'),node.get('dataid','')] if re.fullmatch('[0-9a-fA-F]{32}',v)))
        nested=field(node,'recordxml',8_000_000) or field(node,'recorditem',8_000_000)
        if nested: item['items'],item['truncated']=forward_items(parse_xml(nested),depth+1)
        items.append(item)
    return items,len(nodes)>LIMIT

def enrich(record,root,local_type):
    details=record['details'];details['display_version']=VERSION
    if root is None: return
    base=local_type & 0xffffffff
    app=root.find('.//appmsg')
    sub=str(local_type>>32) if local_type>>32 else field(app,'type')
    rich=None
    if base in (34,43):
        node=root.find('.//voicemsg' if base==34 else './/videomsg')
        if node is not None:
            details['duration']=number(node.get('voicelength') if base==34 else node.get('playlength'),1000 if base==34 else 1)
    if base==49 and sub=='57':
        quote=app.find('refermsg') if app is not None else None
        if quote is not None:
            content=field(quote,'content'); qtype=field(quote,'type')
            nested=parse_xml(content)
            if nested is not None and qtype!='1': content=field(nested,'.//title') or field(nested,'.//des') or {'3':'图片','34':'语音','43':'视频','47':'表情','49':'分享内容'}.get(qtype,'引用内容')
            rich=dict(type='quote',sender=field(quote,'displayname',256),text=content,
                source_id=field(quote,'svrid',64),kind=qtype)
            record['text']=field(app,'title') or record['text']
    elif base==49 and sub in ('19','24'):
        nested=parse_xml(field(app,'recorditem',8_000_000))
        items,truncated=forward_items(nested)
        rich=dict(type='forward',items=items,truncated=truncated,title=field(app,'title',512))
        record['text']='\n'.join(f"{x['sender']+'：' if x['sender'] else ''}{x['text'] or x['title'] or x['kind']}" for x in items)[:100000] or record['text']
    elif base==48:
        node=root.find('.//location')
        if node is not None:
            rich=dict(type='location',title=node.get('poiname','')[:512],text=node.get('label','')[:10000],latitude=node.get('x',''),longitude=node.get('y',''))
            record['title']=rich['title'] or '位置';record['text']=rich['text']
    elif base==42:
        rich=dict(type='contact',title=root.get('nickname','')[:512],text=root.get('sign','')[:10000],username=root.get('username','')[:256],alias=root.get('alias','')[:256],region=' '.join(filter(None,[root.get('province'),root.get('city')])))
        record['title']=rich['title'] or '联系人名片';record['text']=rich['text']
    elif base==49 and sub in ('2000','2001'):
        node=app.find('wcpayinfo') if app is not None else None
        rich=dict(type='transfer' if sub=='2000' else 'redpacket',
            title=field(node,'feedesc',512) if sub=='2000' else field(node,'sendertitle',512) or field(node,'receivertitle',512),
            text=field(node,'pay_memo') if sub=='2000' else field(node,'senderdes') or field(node,'receiverdes'),
            status=field(node,'paysubtype',64))
        record['title']=rich['title'] or ('转账' if sub=='2000' else '红包');record['text']=rich['text'] or '仅展示这条消息记载的内容，后续领取状态以微信为准'
    elif base==49 and sub in ('51','62'):
        feed=app.find('.//finderFeed') if app is not None else None
        if feed is None and app is not None: feed=app.find('.//finderLive')
        rich=dict(type='channel',title=field(feed,'desc',512) or field(app,'title',512),sender=field(feed,'nickname',256),text=field(app,'des'),
            url=safe_url(field(app,'url')),media=[])
        if feed is not None:
            for node in feed.findall('.//media')[:20]:
                rich['media'].append(dict(url=safe_url(field(node,'url')),duration=number(field(node,'videoPlayLen')),title=field(node,'description',512)))
        record['title']=rich['title'] or '视频号';record['text']=rich['text'] or '视频号分享，完整内容需要在微信中查看'
    elif base==49 and sub in ('33','36'):
        rich=dict(type='miniapp',title=field(app,'title',512),text=field(app,'des'),sender=field(app,'sourcedisplayname',256),url=safe_url(field(app,'url')))
    elif base==49 and sub=='6':
        rich=dict(type='file',title=field(app,'title',512),extension=field(app,'appattach/fileext',32),size=field(app,'appattach/totallen',32))
    elif base==10000:
        text=field(root,'.//revokemsg/replacemsg') or field(root,'.//plain')
        if not text:
            text=field(root,'.//template')
            for link in root.findall('.//link_list/link'):
                name=link.get('name','')
                value='、'.join(x.text or '' for x in link.findall('.//nickname')) or field(link,'.//title') or field(link,'.//username')
                if name: text=text.replace('$'+name+'$',value)
        if text: record['text']=text;record['title']='系统消息'
        rich=dict(type='system',text=record['text'])
    if rich: details['rich']=rich


def repair_display_metadata(request,root,emit,acknowledge):
    """Upgrade committed raw messages even while the live source is temporarily locked."""
    import base64,json,sqlite3
    from pathlib import Path
    from contextlib import closing
    from .live_import import normalize_live,content_text,AssetIndex
    if not request.get('library_path'):return
    with closing(sqlite3.connect(Path(request['library_path']).resolve().as_uri()+'?mode=ro',uri=True,timeout=3)) as c:
        c.execute('PRAGMA query_only=ON')
        pending=c.execute("SELECT stream_id,payload FROM records WHERE source='wechat' AND account_id=? AND COALESCE(json_extract(payload,'$.details.display_version'),0)<? AND (json_extract(payload,'$.details.raw.local_type') & 4294967295)!=1",(root.name,VERSION)).fetchall()
    if not pending:return
    pending.sort(key=lambda row:row[0])
    emit('status',dict(state='reading',message='正在升级已有消息的展示，可继续查看聊天',scanned=0,unavailable=0))
    assets=AssetIndex(root);batch=[];stream=None;size=0
    def send():
        if batch:acknowledge(emit('batch',dict(schema_version=1,source='wechat',account_id=root.name,stream_id=stream,records=batch)))
    for name,payload in pending:
        old=json.loads(payload);raw=old.get('details',{}).get('raw',{}).copy()
        for k,v in list(raw.items()):
            if isinstance(v,dict) and 'base64' in v:raw[k]=base64.b64decode(v['base64'])
        updated=normalize_live(raw,old['conversation_id'],{},old.get('details',{}).get('origin','chat'))
        updated['conversation_name']=old['conversation_name']
        previous=old.get('details') or {}
        updated['details']={**previous,**updated['details'],'attachments':previous.get('attachments',[]),'raw':previous.get('raw',{})}
        for key in ('sender','sender_id','sticker_md5'):
            if previous.get(key):updated['details'][key]=previous[key]
        old_attachments=updated['details']['attachments']
        updated['details']['attachments']=[]
        updated['details'].pop('asset_key',None)
        try:original=content_text(raw.get('message_content',raw.get('content','')))
        except Exception:original=''
        assets.attach(updated,original)
        # Keep verified previous hardlink associations when a filename-only rescan has no match.
        if not updated['details'].get('attachments') and old_attachments:
            from .live_assets import checked_path
            kept=[]
            for item in old_attachments:
                try:
                    path=checked_path(root,item['locator'])
                    if updated['kind']=='video' and path.suffix.lower() not in ('.mp4','.mov','.m4v'):continue
                    kept.append(item)
                except Exception:continue
            updated['details']['attachments']=kept
            updated['details']['attachment_status']='located' if kept else 'missing'
            if kept:updated['details']['asset_key']='wechat-resource:'+kept[0]['locator']
        length=len(json.dumps(updated,ensure_ascii=False).encode())
        if batch and (name!=stream or len(batch)>=200 or size+length>10_000_000):send();batch=[];size=0
        stream=name;batch.append(updated);size+=length
    send()
