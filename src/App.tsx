import {MessageText} from './components/MessageText';
import {AccountMenu} from './components/AccountMenu';
import {useAccounts} from './hooks/useAccounts';
import './ai.css';
import {DocumentPreview} from './components/Documents';
import { PlaybackViewer, MediaTile, playable } from './components/Playback';
import { RichMessage } from './components/RichMessage';
import { DateFilter } from './components/DateFilter';
import { Album, AlbumViewer } from './components/Album';
import { dateLabel, recordDay } from './domain/dates';
import { Fragment, Suspense, lazy, useEffect, useRef, useState } from 'react';
import {useChatScroll} from './components/useChatScroll';
import {useFeedScroll} from './components/useFeedScroll';
import {feedKey} from './domain/message-pages';
import {subscribeLibraryUpdates} from './services/live-events';
import { Avatar, ImageThumb, Lightbox, RecordImageViewer, isPicture, bestVisual, categoryNames, mediaSrc, messageKind } from './components/Media';
import { ArrowLeft, ArrowUpRight, Bookmark, MoreHorizontal, Search, Settings, X } from 'lucide-react';
import { kindNames, type Asset, type ContentRecord, type Page, type Query, type SyncStatus, type View } from './domain/types';
import { outgoing, conversationTime } from './domain/chat';
import { backend, desktop } from './services/backend';
import { errorMessage, queryFor, useLibrary } from './stores/library';

const initialSync: SyncStatus = { state: 'checking', message: '正在连接微信', inserted: 0, scanned: 0, unavailable: 0, has_more: false };
const AiPage=lazy(()=>import('./components/AiPage').then(m=>({default:m.AiPage})));
const ModelSettings=lazy(()=>import('./components/ModelSettings').then(m=>({default:m.ModelSettings})));
const date = (value: string) => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
const time = (row: ContentRecord) => row.record.details?.timestamp_known === false ? '时间未识别' : date(row.record.occurred_at);
const origin = (row: ContentRecord) => ({ chat: '聊天', favorite: '微信收藏', moments: '朋友圈' }[row.record.details?.origin ?? 'chat']);
let syncRequest: Promise<SyncStatus> | null = null;
function synchronize() { syncRequest ??= backend.autoSync().finally(() => { syncRequest = null; }); return syncRequest; }

function MessageList({ rows, anchor, onSelect, fromStart=false, followLatest=false, loadOlder, hasMore=false, loadingOlder=false, historyError }: { rows: ContentRecord[]; anchor?: string; fromStart?:boolean; followLatest?:boolean; onSelect: (row: ContentRecord) => void; loadOlder?:()=>Promise<void>; hasMore?:boolean; loadingOlder?:boolean; historyError?:string | null }) {
  const scroll=useChatScroll({rows,anchor,fromStart,followLatest,loadOlder,hasMore,loadingOlder,historyError});
  return <div className="messages" ref={scroll.container} onScroll={scroll.onScroll} onWheel={event=>{if(event.deltaY<0)scroll.retryAtTop();}} onTouchMove={scroll.retryAtTop}><div ref={scroll.content}>
    {loadOlder && <div ref={scroll.top} className="history-status" role="status">{loadingOlder ? '正在加载…' : historyError ? '暂时没能加载，向上滑动重试' : !hasMore && rows.length ? '已到最早记录' : ''}</div>}
    {rows.map((row,index) => {
    const mine=outgoing(row);const picture=row.record.kind==='image' || row.record.details?.message_type==='sticker';
    const day=recordDay(row);const newDay=index===0 || day!==recordDay(rows[index-1]);
    const separator=newDay || Math.abs(Date.parse(row.record.occurred_at)-Date.parse(rows[index-1].record.occurred_at))>=300000;
    return <Fragment key={row.id}>{newDay && <div className="message-day">{dateLabel(day)}</div>}{separator && <div className="message-time">{day ? new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'}).format(new Date(row.record.occurred_at)) : ''}</div>}
      <button data-message-id={row.id} className={`message ${mine ? 'outgoing' : 'incoming'} ${row.id===anchor ? 'anchored' : ''}`} onClick={()=>onSelect(row)}>
        <Avatar path={row.record.details?.sender_avatar_path ?? (row.source==='demo' ? row.record.details?.avatar_path : undefined)} name={mine ? '我' : row.record.details?.sender || row.record.conversation_name}/>
        <span className="message-content"><span className="message-sender">{mine ? '我' : row.record.details?.sender || row.record.conversation_name}</span>
          <span className={`message-bubble ${picture ? 'picture-bubble' : ''}`}>{picture ? <ImageThumb row={row}/> : playable(row)?<MediaTile row={row}/>:<span className="message-body"><RichMessage row={row}/></span>}
          {row.record.kind!=='text' && <span className="message-kind">{messageKind(row)}</span>}</span>
        </span>
      </button></Fragment>;
  })}</div>{scroll.unread && followLatest && <button className="new-messages" onClick={scroll.jumpLatest}>有新消息 · 回到最新</button>}</div>;
}

function Detail({ row, onContext, onBack, onSaved, notify }: { row: ContentRecord; onContext: (row: ContentRecord) => void; onBack?: () => void; onSaved: () => Promise<void>; notify: (message: string) => void }) {
  const [playing,setPlaying]=useState(false);
  const [asset, setAsset] = useState<Asset | null>(null);
  const [assetError, setAssetError] = useState('');
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [sources, setSources] = useState<Page | null>(null);
  const [lightbox,setLightbox]=useState(false);
  const recovered=bestVisual(row);
  const shown=recovered ?? asset;
  const imageCaption=shown ? `${shown.width && shown.height ? `${shown.width} × ${shown.height} · ` : ''}${shown.thumbnail ? '仅缩略图' : shown.first_frame ? '已恢复静态画面' : shown.animated ? '动态图' : '图片'}${shown.first_frame ? ' · 仅首帧，完整动态未核验' : ''}` : '';
  const picture = row.record.kind === 'image' || row.record.details?.message_type === 'sticker';
  const attachment = picture || ['file','video','audio'].includes(row.record.kind);
  const available = !!row.record.details?.attachments?.length;
  useEffect(() => {
    let alive = true; setAsset(null); setAssetError(''); setSources(null); setLoading(false);
    if (desktop && picture && available && !recovered?.preview_path) {
      setLoading(true);
      void backend.prepareAsset(row.id).then(result => { if (alive) setAsset(result); }).catch(error => { if (alive) setAssetError(errorMessage(error)); }).finally(() => { if (alive) setLoading(false); });
    }
    return () => { alive = false; };
  }, [row.id, picture, available, recovered?.preview_path]);
  async function action(fn: () => Promise<void>) { if (working) return; setWorking(true); try { await fn(); } catch (error) { notify(errorMessage(error)); } finally { setWorking(false); } }
  return <>
    <div className="reader-tools">{onBack && <button className="icon-button" aria-label="返回" onClick={onBack}><ArrowLeft/></button>}<Avatar path={row.record.details?.avatar_path} name={row.record.conversation_name} category={row.record.details?.category}/><span>{origin(row)} · {row.record.conversation_name}</span>
      <button className="icon-button favorite" aria-label={row.saved ? '取消本地标记' : '标记到收藏'} aria-pressed={row.saved} disabled={working} onClick={() => void action(onSaved)}><Bookmark fill={row.saved ? 'currentColor' : 'none'}/></button></div>
    <article>
      <h2>{row.record.title || kindNames[row.record.kind]}</h2><time>{time(row)}</time>
      {row.record.details?.source_saved && <p className="source-note">来自微信收藏 · 本地标记不改变微信收藏</p>}
      {row.record.kind!=='file' ? <div className="reader-body"><RichMessage row={row} expanded/></div> : row.record.text && row.record.text!==row.record.title ? <div className="reader-body"><MessageText text={row.record.text}/></div> : null}
      {playable(row) && <button className="media-open" onClick={()=>setPlaying(true)}><MediaTile row={row}/></button>}
      {picture && shown?.preview_path && <figure className="asset-preview"><button className="image-open" aria-label="放大图片" onClick={() => setLightbox(true)}><img src={mediaSrc(shown.preview_path)} alt={row.record.title || '微信图片'} onError={() => setAssetError('图片预览失败，可尝试打开原件')}/></button><figcaption>{imageCaption} · 点击放大</figcaption></figure>}
      {attachment && <div className="attachment-status" role="status">{loading ? '正在读取图片…' : assetError || (row.source === 'demo' && shown?.preview_path ? '人工示例图片 · 可放大查看' : !available ? '本机未找到原件，消息已保留' : picture ? shown?.preview_path ? '图片已恢复，可放大查看' : '图片已定位，正在恢复可查看版本' : `${row.record.details?.attachments?.[0]?.name ?? kindNames[row.record.kind]} · ${Math.ceil((asset?.size ?? row.record.details?.attachments?.[0]?.size ?? 0)/1024).toLocaleString()} KB`)}
        {available && !loading && <button className="original-link" disabled={working} onClick={() => void action(() => backend.openOriginal(row.id))}>{shown?.thumbnail ? '打开缩略图' : '打开本地附件'}<ArrowUpRight size={16}/></button>}
        {available && row.record.kind==='file' && <button className="text-button" disabled={working} onClick={()=>void action(()=>backend.revealOriginal(row.id))}>在文件夹中显示</button>}
      </div>}
      {row.record.kind==='file' && <DocumentPreview row={row}/>}
      {row.record.url && <a className="original-link" href={row.record.url} onClick={event => { event.preventDefault(); void action(() => backend.openUrl(row.record.url!)); }}>打开链接<ArrowUpRight size={16}/></a>}
      {(row.record.details?.origin ?? 'chat') === 'chat' && <div className="provenance"><button className="text-button" onClick={() => onContext(row)}>查看聊天上下文</button>
        {(row.record.details?.occurrences ?? 0) > 1 && <button className="text-button" disabled={working} onClick={() => void action(async () => setSources(await backend.assetSources(row.id)))}>查看 {row.record.details?.occurrences} 次分享出处</button>}
        {sources?.records.map(source => <button className="source-row" key={source.id} onClick={() => onContext(source)}>{source.record.conversation_name}<time>{time(source)}</time></button>)}
      </div>}
      {row.source === 'demo' && <p className="demo-note">人工编写的示例内容</p>}
    </article>
    {lightbox && shown?.preview_path && <Lightbox path={shown.preview_path} title={row.record.title || '微信图片'} caption={imageCaption} onClose={() => setLightbox(false)}/>}
    {playing && <PlaybackViewer row={row} onClose={()=>setPlaying(false)}/>}
  </>;
}

export default function App() {
  const [ai,setAi]=useState(false);
  const [aiOpened,setAiOpened]=useState(false);
  const [settings,setSettings]=useState(false);
  const lib = useLibrary();
  const account=useAccounts(id=>{
    if(id===useLibrary.getState().accountId)return;
    clearReader();setImage(null);setPlaying(null);setAlbumImage(null);setMenu(false);
    useLibrary.getState().setAccount(id);
  });
  const [sync, setSync] = useState(initialSync);
  const [notice, setNotice] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mobileReader, setMobileReader] = useState(false);
  const [context, setContext] = useState<{ anchor: ContentRecord; page: Page } | null>(null);
  const [detail, setDetail] = useState<ContentRecord | null>(null);
  const [image, setImage] = useState<ContentRecord | null>(null);
  const [playing,setPlaying]=useState<ContentRecord|null>(null);
  const [albumImage,setAlbumImage]=useState<{row:ContentRecord;page:Page;query:Query} | null>(null);
  const album=lib.view!=='chats' && lib.kind==='image' && !context;
  const feed=useFeedScroll({rows:lib.page.records,view:lib.view,scope:`${lib.revision}:${album}`,enabled:lib.view!=='chats',hasMore:!lib.feedDone && lib.page.records.length<lib.page.total,loading:lib.loading || lib.loadingMore,error:lib.moreError,loadMore:lib.loadMore});
  const contextVersion = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = detail ? lib.page.records.find(row=>row.id===detail.id) ?? detail : lib.page.records.find(row => row.id === lib.selected);
  useEffect(()=>subscribeLibraryUpdates(),[]);
  useEffect(() => {
    let disposed = false; let timer: ReturnType<typeof setTimeout>;
    let lastProgress='';
    async function tick() {
      let delay = 8000;
      try {
        const result = await synchronize(); if (disposed) return; setSync(result);void account.refresh();
        const progress=JSON.stringify([result.state,result.inserted,result.scanned,result.unavailable,result.has_more,result.live_state,result.live_inserted]);
        // No full library reload merely because another status poll completed.
        if(progress!==lastProgress && (result.state!=='reading' || result.inserted>0 || result.scanned>0 || (result.live_inserted ?? 0)>0))await useLibrary.getState().refresh(true);
        lastProgress=progress;
        delay = result.has_more ? 3000 : 8000;
      }
      catch (error) { if (!disposed) setSync({ ...initialSync, state: 'error', message: errorMessage(error) }); }
      if (!disposed && desktop) timer = setTimeout(() => void tick(), delay);
    }
    // Render the committed local library before starting decryption/media work.
    void account.refresh().then(()=>useLibrary.getState().refresh()).then(()=>{if(!disposed)void tick();});
    return () => { disposed = true; clearTimeout(timer); };
  }, []);
  useEffect(() => { if(lib.revision===0)return;const timer = setTimeout(() => void lib.refresh(), 180); return () => clearTimeout(timer); }, [lib.revision, lib.refresh]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); search.current?.focus(); } if (e.key === 'Escape') setMenu(false); };
    const outside = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    window.addEventListener('keydown',key); window.addEventListener('pointerdown',outside);
    return () => { window.removeEventListener('keydown',key); window.removeEventListener('pointerdown',outside); };
  }, []);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(null), 8000); return () => clearTimeout(timer); }, [notice]);
  function clearReader() { contextVersion.current++; setContext(null); setDetail(null); setMobileReader(false); }
  function openAlbum(row:ContentRecord){setAlbumImage({row,page:lib.page,query:{...queryFor(lib)}});}
  function openMessage(row:ContentRecord) { if(isPicture(row))setImage(row);else if(playable(row))setPlaying(row);else setDetail(row); }
  async function showContext(row: ContentRecord) {
    const version = ++contextVersion.current;
    try { const page = await backend.context(row.id); if (version === contextVersion.current) { setContext({ anchor: row, page }); setDetail(null); setMobileReader(true); } }
    catch (error) { setNotice(errorMessage(error)); }
  }
  async function action(fn: () => Promise<void>) { if (busy) return; setBusy(true); setMenu(false); try { await fn(); } catch (error) { setNotice(errorMessage(error)); } finally { setBusy(false); } }
  const offline=!!account.overview?.selected && !account.overview.detection_error && account.overview.selected!==account.overview.live_account;
  const chooseAccount=!!account.overview?.accounts.length && !account.overview.selected;
  const statusMessage=offline?'正在查看本地历史资料 · 更新内容需登录此账号':sync.message;
  const feedFooter=<div ref={feed.bottom} className="feed-status" role="status">{lib.loadingMore ? '正在加载更多…' : lib.moreError ? <><span>暂时没能加载，向下滑动重试</span><button className="text-button" onClick={()=>void lib.loadMore()}>重试加载</button></> : lib.page.records.length ? lib.feedDone ? '已显示全部内容' : `已加载 ${lib.page.records.length} 条 · 下滑继续` : ''}</div>;
  return <main className="app" inert={account.switching} aria-busy={account.switching}>
    <header className="app-header"><h1>LookWechat</h1><nav className="tabs" aria-label="内容分类">{([['chats','聊天'],['materials','资料'],['saved','收藏']] as [View,string][]).map(([view,label]) => <button key={view} aria-current={!ai && lib.view === view ? 'page' : undefined} onClick={() => { setAi(false); clearReader(); lib.setView(view); }}>{label}</button>)}<button aria-current={ai?'page':undefined} onClick={()=>{clearReader();setAiOpened(true);setAi(true);}}>AI</button></nav>
      <button className="icon-button settings-entry" aria-label="设置" onClick={()=>setSettings(true)}><Settings/></button>
      <AccountMenu overview={account.overview} error={account.error} busy={account.switching} onSwitch={id=>void account.select(id)} onRefresh={()=>void account.refresh()}/>
      <p className="sync-status" role="status" title={sync.background_message || sync.message}>{statusMessage}</p><div className="more" ref={menuRef}><button className="icon-button" aria-label="更多操作" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal/></button>{menu && <div className="menu">{(['markdown','json'] as const).map(format => <button key={format} disabled={busy || !lib.page.total} onClick={() => void action(async () => { if (await backend.export(queryFor(lib),format)) setNotice('已导出'); })}>导出为 {format === 'markdown' ? 'Markdown' : 'JSON'}</button>)}</div>}</div>
    </header>
    {aiOpened && <div className="ai-container" hidden={!ai}><Suspense fallback={<p role="status">正在打开 AI…</p>}>{account.ready?<AiPage key={lib.accountId} active={ai && !settings && !account.switching} onSettings={()=>setSettings(true)} beforeAccountSwitch={account.beforeSwitch}/>:<p role="status">正在确认账号资料库…</p>}</Suspense></div>}
    {ai ? null : !lib.stats.total && !lib.search && !lib.kind ? <section className="connection-screen"><h2>{chooseAccount ? '选择要查看的账号资料库' : sync.state === 'waiting' ? '登录微信，就从这里开始。' : sync.state === 'reading' ? '正在整理微信内容' : sync.state === 'checking' ? '正在连接微信' : '还没有导入内容'}</h2><p>{chooseAccount ? '点击右上角头像，选择一个本机已导入的账号。' : sync.state === 'waiting' ? '在电脑微信中完成登录，内容会自动出现在这里。' : sync.message}</p>{desktop && sync.state === 'waiting' && <button className="login-button" disabled={busy} onClick={() => void action(() => backend.openWechat())}>打开微信</button>}<span className="connection-footnote">内容只保存在这台电脑</span></section> : <>
      {lib.view !== 'chats' && <div className="toolbar"><div className="search-field"><Search size={18}/><input ref={search} aria-label="搜索内容" placeholder="搜索标题、内容或来源" value={lib.search} onChange={e => { clearReader(); lib.setSearch(e.target.value); }}/>{lib.search && <button className="icon-button" aria-label="清空搜索" onClick={() => { clearReader(); lib.setSearch(''); }}><X/></button>}</div>
        {<><select aria-label="内容类型" value={lib.kind} onChange={e => { clearReader(); lib.setKind(e.target.value); }}><option value="">全部类型</option>{Object.entries(kindNames).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select><select aria-label="内容来源" value={lib.origin} onChange={e => { clearReader(); lib.setOrigin(e.target.value); }}><option value="">全部来源</option><option value="chat">聊天</option><option value="favorite">微信收藏</option><option value="moments">朋友圈</option></select></>}
        <select aria-label="会话分类" value={lib.category} onChange={e => { clearReader(); lib.setCategory(e.target.value); }}><option value="">全部会话</option>{Object.entries(categoryNames).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>
        {lib.view==='materials' && <button className="text-button" aria-pressed={lib.kind==='image'} onClick={()=>{clearReader();lib.setKind(lib.kind==='image' ? '' : 'image');}}>图片相册</button>}
        <DateFilter key={`${lib.view}:${lib.kind}`} query={queryFor(lib)} value={lib.period} months={lib.kind==='image'} onChange={period=>{clearReader();lib.setPeriod(period);}}/>
        <span className="count">{`${lib.page.total.toLocaleString()} 条`}</span>
      </div>}
      {lib.error && <p className="inline-error" role="alert">{lib.error}</p>}
      <div ref={album ? feed.container : undefined} onScroll={album ? feed.onScroll : undefined} onWheel={album ? feed.retry : undefined} onTouchMove={album ? feed.retry : undefined} className={`library ${lib.view === 'chats' ? 'chat-library' : ''} ${mobileReader ? 'show-reader' : ''} ${album ? 'album-library' : ''}`} aria-busy={lib.loading}>
        {album ? <Album page={lib.page} view={lib.view} onOpen={openAlbum} footer={feedFooter}/> : <>
        <section ref={lib.view!=='chats' ? feed.container : undefined} onScroll={feed.onScroll} onWheel={feed.retry} onTouchMove={feed.retry} className={`record-list ${lib.view==='chats' ? 'conversation-list' : ''}`} aria-label={lib.view === 'chats' ? '会话列表' : '内容列表'}>
          {lib.view==='chats' && <div className="conversation-nav"><div className="search-field"><Search size={18}/><input ref={search} aria-label="搜索内容" placeholder="搜索联系人或聊天消息" value={lib.search} onChange={e=>{clearReader();lib.setSearch(e.target.value);}}/>{lib.search && <button className="icon-button" aria-label="清空搜索" onClick={()=>{clearReader();lib.setSearch('');}}><X/></button>}</div>
            <nav className="chat-categories" aria-label="会话分类">{[['private','个人'],['group','群聊'],['official','公众号'],['','全部']].map(([key,label])=><button key={key} aria-pressed={lib.category===key} onClick={()=>{clearReader();lib.setCategory(key);}}>{label}<span>{lib.conversationCounts[key] ?? 0}</span></button>)}</nav>
            <p className="conversation-hint">{lib.search ? '在当前分类中搜索' : lib.category==='private' ? '个人聊天' : lib.category==='group' ? '群聊' : lib.category==='official' ? '公众号' : '全部会话'}<span>{lib.conversations.length} 个</span></p>
          </div>}
          {lib.view === 'chats' ? lib.conversations.map(c => <button key={`${c.account_id}:${c.conversation_id}`} className={`record-row conversation-row ${lib.conversation?.conversation_id===c.conversation_id && lib.conversation.account_id===c.account_id ? 'selected' : ''}`} aria-pressed={lib.conversation?.conversation_id===c.conversation_id && lib.conversation.account_id===c.account_id} onClick={()=>{clearReader();lib.setConversation(c);setMobileReader(true);}}>
            <Avatar path={c.avatar_path} name={c.name} category={c.category}/><span className="conversation-copy"><span className="conversation-title"><strong>{c.name}</strong><time>{conversationTime(c.last_at)}</time></span><span className="conversation-preview"><MessageText text={c.preview || '暂无可显示的消息'}/></span></span>
          </button>) : lib.page.records.map(row => <button key={feedKey(row,lib.view)} data-feed-key={feedKey(row,lib.view)} className={`record-row ${row.id === lib.selected ? 'selected' : ''}`} aria-pressed={row.id === lib.selected} onClick={() => { if(isPicture(row)){setImage(row);return;} clearReader(); lib.select(row.id); setMobileReader(true); }}>{row.record.kind === 'image' && <ImageThumb row={row}/>}<div className="row-identity"><Avatar path={row.record.details?.avatar_path} name={row.record.conversation_name} category={row.record.details?.category}/><span>{row.record.conversation_name}</span></div><div className="row-meta"><span>{messageKind(row)}</span><time>{time(row)}</time></div><h3>{row.record.title || kindNames[row.record.kind]}</h3><p><MessageText text={row.record.text}/></p><span className="row-kind">{kindNames[row.record.kind]} · {origin(row)}{row.saved ? ' · 已标记' : ''}{(row.record.details?.occurrences ?? 0) > 1 ? ` · ${row.record.details?.occurrences} 次分享` : ''}</span></button>)}
          {!(lib.view === 'chats' ? lib.conversations.length : lib.page.records.length) && <div className="empty"><p>{lib.loading ? '正在读取' : lib.view === 'chats' && lib.category ? `${lib.category==='private'?'个人':categoryNames[lib.category] ?? '当前'}分类中没有找到相关内容` : lib.view === 'saved' && !lib.search ? '微信收藏与本地标记会出现在这里' : '没有找到相关内容'}</p>{!lib.loading && lib.view==='chats' && lib.category && (lib.conversationCounts['']??0)>0 && <button className="text-button" onClick={()=>{clearReader();lib.setCategory('');}}>查看全部会话中的 {lib.conversationCounts['']} 个结果</button>}{(lib.search || lib.kind || lib.origin || lib.category) && <button className="text-button" onClick={() => { lib.setSearch(''); lib.setKind(''); lib.setOrigin(''); lib.setCategory(''); }}>清除筛选</button>}</div>}
          {lib.view !== 'chats' && feedFooter}
        </section>
        <section className={`reader ${lib.view==='chats' && !detail && !context ? 'chat-reader' : ''}`} aria-label="内容详情">
          <button className="icon-button back-button mobile-back" aria-label="返回列表" onClick={() => setMobileReader(false)}><ArrowLeft/></button>
          {context && !detail ? <><div className="reader-tools"><button className="icon-button" aria-label="返回资料" onClick={() => { contextVersion.current++; setContext(null); }}><ArrowLeft/></button><span>{context.anchor.record.conversation_name} · 前后各最多 25 条消息</span></div><MessageList rows={context.page.records} anchor={context.anchor.id} onSelect={openMessage}/></> : lib.view === 'chats' && !detail ? <><div className="reader-tools chat-heading">{lib.conversation && <Avatar path={lib.conversation.avatar_path} name={lib.conversation.name} category={lib.conversation.category}/>}<div><strong>{lib.conversation?.name ?? '选择一个联系人'}</strong><span>{lib.conversation ? `${categoryNames[lib.conversation.category ?? 'unknown']} · ${lib.loading ? '正在读取记录' : `${lib.page.total.toLocaleString()} 条记录`}` : '这里会显示与对方的聊天记录'}</span></div>{lib.conversation && <DateFilter key={`${lib.conversation.account_id}:${lib.conversation.conversation_id}`} query={queryFor(lib)} value={lib.period} onChange={lib.setPeriod}/>}<span className="read-only-note">只读记录</span></div>
            {lib.conversation ? <><MessageList key={`${lib.conversation.account_id}:${lib.conversation.conversation_id}:${lib.period}:${lib.search}`} fromStart={!!lib.period} followLatest={!lib.period} rows={[...lib.page.records].reverse()} onSelect={openMessage} loadOlder={lib.loadOlder} hasMore={!lib.historyDone && lib.page.records.length<lib.page.total} loadingOlder={lib.loadingOlder} historyError={lib.historyError}/></> : <div className="empty">{lib.loading ? '正在读取联系人' : '当前分类没有匹配的会话'}</div>}</> : selected ? <Detail key={selected.id} row={selected} onContext={row => void showContext(row)} onBack={detail ? () => setDetail(null) : undefined} notify={setNotice} onSaved={async () => { await backend.setSaved(selected.id,!selected.saved); if (detail) setDetail({ ...detail, saved: !selected.saved }); await lib.refresh(); }}/> : <div className="empty">选择一条内容</div>}
        </section>
        </>}
      </div>
      {lib.view!=='chats' && feed.hasNew && <button className="feed-update" onClick={feed.jumpTop}>有新内容 · 回到最新</button>}
    </>}
    {settings && <Suspense fallback={<p role="status">正在打开设置…</p>}><ModelSettings onClose={()=>setSettings(false)}/></Suspense>}
    {notice && <div className="toast" role="alert">{notice}<button className="icon-button" aria-label="关闭提示" onClick={() => setNotice(null)}><X/></button></div>}
    {albumImage && <AlbumViewer row={albumImage.row} page={albumImage.page} query={albumImage.query} onClose={()=>setAlbumImage(null)} onContext={row=>{setAlbumImage(null);void showContext(row);}}/>}
    {image && <RecordImageViewer key={image.id} row={image} onClose={()=>setImage(null)}/>}
    {playing && <PlaybackViewer key={playing.id} row={playing} onClose={()=>setPlaying(null)}/>}
  </main>;
}
