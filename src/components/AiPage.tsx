import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowUp,Square,Plus,ArrowUpRight,PanelLeft,Search,ChevronDown,Pencil,Trash2,Undo2} from 'lucide-react';
import {backend,desktop} from '../services/backend';
import {applyAiEvent,emptyAiResult,aiCapabilities,type AiSession,type AiTurn,type AiSelection,type AiScope,type AiDraft} from '../domain/ai';
import {createAiEventBuffer} from '../domain/aiStream';
import {useAiDraft} from '../hooks/useAiDraft';
import {errorMessage} from '../stores/library';
import {AiTurnView} from './AiTurnView';
import {AiScopePicker} from './AiScopePicker';
import {AiSourceReader} from './AiSourceReader';
export {AiAnswer} from './AiTurnView';

export function AiPage({active,onSettings,beforeAccountSwitch,accountControl}:{active:boolean;onSettings:()=>void;beforeAccountSwitch?:{current:(()=>Promise<void>)|null};accountControl?:ReactNode}){
  const [sessions,setSessions]=useState<AiSession[]>([]);const [session,setSession]=useState<string|null>(null);
  const [turns,setTurns]=useState<AiTurn[]>([]);const [running,setRunning]=useState(false);const [loading,setLoading]=useState(false);
  const [notice,setNotice]=useState<{text:string;error:boolean}|null>(null);
  const [workspaceError,setWorkspaceError]=useState('');const [workspaceRetry,setWorkspaceRetry]=useState(0);
  const fail=useCallback((text:string)=>setNotice({text,error:true}),[]);
  const editor=useAiDraft(fail);const editorRef=useRef(editor);editorRef.current=editor;
  const {text:prompt,selection,scope}=editor.draft;
  const [pendingDraft,setPendingDraft]=useState<AiDraft|null>(null);
  const current=useRef<string|null>(null);const selected=useRef<string|null>(null);const revision=useRef(0);
  const cancelled=useRef(false);
  const alive=useRef(true);const scroll=useRef<HTMLDivElement>(null);const follow=useRef(true);
  const [model,setModel]=useState('');const [account,setAccount]=useState('');const accountRef=useRef<string|null>(null);
  const [source,setSource]=useState<string|null>(null);const [historyOpen,setHistoryOpen]=useState(false);
  const [historySearch,setHistorySearch]=useState('');const [capabilitiesOpen,setCapabilitiesOpen]=useState(false);
  const [trash,setTrash]=useState(false);const [deleted,setDeleted]=useState<string|null>(null);
  const [renaming,setRenaming]=useState<string|null>(null);const [title,setTitle]=useState('');
  const [unread,setUnread]=useState(false);const composer=useRef<HTMLTextAreaElement>(null);
  const [timing,setTiming]=useState({started:0,last:0,activity:''});const buffer=useRef<ReturnType<typeof createAiEventBuffer>|null>(null);
  useEffect(()=>{
    if(!beforeAccountSwitch)return;
    beforeAccountSwitch.current=async()=>{if(current.current || loading)throw new Error('请先停止或等待 AI 任务完成，再切换账号');await editorRef.current.flush();};
    return()=>{beforeAccountSwitch.current=null;};
  },[beforeAccountSwitch,loading]);
  function focusDraft(text:string){requestAnimationFrame(()=>{const el=composer.current;if(!el)return;el.focus();const start=text.indexOf('关键词');if(start>=0)el.setSelectionRange(start,start+3);});}
  const onCitation=useCallback((id:string)=>{follow.current=false;setSource(id);},[]);
  const draft=useCallback((text:string,reference?:AiSelection,range?:AiScope)=>{
    if(desktop && !editorRef.current.ready)return;
    const previous=editorRef.current.draft;const next={text,selection:reference,scope:range??previous.scope};
    if(previous.text.trim() && previous.text!==text){setPendingDraft(next);return;}
    editorRef.current.change(next);focusDraft(text);
  },[]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;revision.current++;buffer.current?.dispose();if(current.current)void backend.aiCancel(current.current);};},[]);
  useEffect(()=>{
    if(!active || running || loading)return;let valid=true;let retry:ReturnType<typeof setTimeout>;
    void backend.aiSettings().then(s=>{if(valid)setModel(s.model);}).catch(e=>{if(valid)fail(errorMessage(e));});
    async function initialize(){
      try{
        const [key,list]=await Promise.all([backend.aiWorkspace(),backend.aiSessions(trash)]);if(!valid)return;
        if(accountRef.current!==key || !editorRef.current.ready){
          const changed=accountRef.current!==key;
          if(changed){selected.current=null;setSession(null);setTurns([]);setSource(null);setPendingDraft(null);setAccount(key);}
          if(!await editorRef.current.open(key,changed?'':selected.current??'',()=>valid))return;
          if(!valid)return;accountRef.current=key;
        }
        if(valid){setSessions(list);setWorkspaceError('');}
      }catch(e){if(valid){setWorkspaceError(errorMessage(e));retry=setTimeout(()=>void initialize(),8000);}}
    }
    void initialize();
    return()=>{valid=false;clearTimeout(retry);};
  },[active,trash,fail,workspaceRetry,running,loading]);
  useEffect(()=>{if(!turns.length){if(scroll.current)scroll.current.scrollTop=0;}else if(follow.current && scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;else if(running)setUnread(true);},[turns,active,running]);
  useEffect(()=>{if(!active)setSource(null);},[active]);
  useEffect(()=>{const el=composer.current;if(el){el.style.height='auto';el.style.height=`${Math.min(180,Math.max(48,el.scrollHeight))}px`;el.style.overflowY=el.scrollHeight>180?'auto':'hidden';}},[prompt,active]);
  useEffect(()=>{if(!active)return;const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();composer.current?.focus();}if(e.key==='Escape'){setCapabilitiesOpen(false);setPendingDraft(null);}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[active]);
  async function openSession(id:string|null){
    if(current.current || loading)return;const v=++revision.current;setLoading(true);setNotice(null);
    try{
      await editorRef.current.flush();const list=id?await backend.aiTurns(id):[];
      if(!await editorRef.current.open(account,id??'',()=>v===revision.current && alive.current))return;
      if(v!==revision.current || !alive.current)return;
      selected.current=id;setSession(id);setTurns(list);setSource(null);setHistoryOpen(false);setUnread(false);setPendingDraft(null);follow.current=true;composer.current?.focus();
    }catch(e){if(v===revision.current && alive.current)fail(errorMessage(e));}
    finally{if(v===revision.current && alive.current)setLoading(false);}
  }
  async function rename(id:string){
    if(current.current || loading)return;setLoading(true);
    try{await backend.aiRenameSession(id,title);setSessions(await backend.aiSessions(trash));setRenaming(null);setNotice({text:'对话已重命名',error:false});}catch(e){fail(errorMessage(e));}finally{setLoading(false);}
  }
  async function moveToTrash(id:string,restore=false){
    if(current.current || loading)return;setLoading(true);
    try{
      await editorRef.current.flush();await backend.aiTrashSession(id,restore);
      if(selected.current===id && !restore){selected.current=null;setSession(null);setTurns([]);setSource(null);await editorRef.current.open(account,'');}
      setSessions(await backend.aiSessions(trash));setDeleted(restore?null:id);setNotice({text:restore?'对话已恢复':'已移入回收站，可随时恢复',error:false});
    }catch(e){fail(errorMessage(e));}finally{setLoading(false);}
  }
  async function send(){
    if(current.current || loading || workspaceError || !editor.ready || !prompt.trim() || !desktop)return;
    if(!model){onSettings();return;}
    if(scope.date_from && scope.date_until && scope.date_from>=scope.date_until){fail('结束日期不能早于开始日期');return;}
    const submitted=editor.draft;const text=prompt.trim();const id=crypto.randomUUID();current.current=id;cancelled.current=false;revision.current++;
    const now=Date.now();setTiming({started:now,last:now,activity:'正在准备提问…'});setRunning(true);setNotice(null);setUnread(false);setPendingDraft(null);follow.current=true;
    setTurns(old=>[...old,{id,prompt:text,result:{...emptyAiResult(),selection,scope}}]);
    const stream=createAiEventBuffer(events=>{
      if(!alive.current || current.current!==id)return;
      const activity=events.slice().reverse().find(event=>event.type==='step'||event.type==='delta');
      setTiming(old=>({...old,last:Date.now(),activity:activity?.type==='step'?activity.message:activity?.type==='delta'?'正在生成回答…':old.activity}));
      setTurns(old=>old.map(t=>t.id===id?{...t,result:events.reduce(applyAiEvent,t.result)}:t));
    });buffer.current=stream;
    try{
      await editorRef.current.flush();
      if(cancelled.current || !alive.current)throw new Error('任务已停止');
      const result=await backend.aiRun({runId:id,sessionId:selected.current,prompt:text,selection:selection??undefined,scope,accountKey:account},event=>{
        if(!alive.current || current.current!==id)return;
        if(event.type==='started'){selected.current=event.session_id;setSession(event.session_id);setTiming(old=>({...old,last:Date.now(),activity:'正在等待模型响应…'}));editorRef.current.accepted(submitted,event.session_id);}
        else stream.push(event);
      });
      stream.finish();if(alive.current && current.current===id)setTurns(old=>old.map(t=>t.id===id?{...t,result}:t));
    }catch(e){stream.finish();if(alive.current && current.current===id)setTurns(old=>old.map(t=>t.id===id?{...t,result:{...t.result,state:cancelled.current?'cancelled':'failed',error:errorMessage(e)}}:t));}
    finally{
      stream.dispose();if(buffer.current===stream)buffer.current=null;if(current.current===id)current.current=null;
      if(alive.current){setRunning(false);void backend.aiSessions(trash).then(list=>{if(alive.current)setSessions(list);}).catch(()=>{});}
    }
  }
  async function stop(){const id=current.current;if(!id)return;cancelled.current=true;try{await backend.aiCancel(id);}catch(e){fail(errorMessage(e));}}
  const save=useCallback(async(runId:string,artifactId:string)=>{if(!selected.current)return;try{if(await backend.aiExport(selected.current,runId,artifactId))setNotice({text:'文件已保存',error:false});}catch(e){fail(errorMessage(e));}},[fail]);
  const copy=useCallback(async(text:string)=>{try{await navigator.clipboard.writeText(text);setNotice({text:'已复制回答',error:false});}catch{fail('复制失败，可以直接选择回答文字复制');}},[fail]);
  return <section className={`ai-page ${historyOpen?'ai-history-open':''} ${source?'ai-has-source':''}`} aria-label="AI 助手">
    <aside className="ai-sidebar"><button className="ai-new" disabled={running||loading} onClick={()=>void openSession(null)}><Plus size={17}/>新建对话</button>
      <div className="ai-history-tabs"><button disabled={running||loading} aria-pressed={!trash} onClick={()=>{setTrash(false);setRenaming(null);}}>最近对话</button><button disabled={running||loading} aria-pressed={trash} onClick={()=>{setTrash(true);setRenaming(null);}}>回收站</button></div>
      <label className="ai-history-search"><Search size={14}/><input aria-label="搜索历史对话" placeholder="搜索对话" value={historySearch} onChange={e=>setHistorySearch(e.target.value)}/></label>
      <div className="ai-sessions">{sessions.filter(s=>s.title.toLocaleLowerCase().includes(historySearch.toLocaleLowerCase())).map(s=><div className="ai-session-row" key={s.id}>
        {renaming===s.id?<form onSubmit={e=>{e.preventDefault();void rename(s.id);}}><input autoFocus aria-label="对话标题" value={title} maxLength={100} onChange={e=>setTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setRenaming(null);}}/><button disabled={loading||running||!title.trim()} type="submit">保存</button><button type="button" onClick={()=>setRenaming(null)}>取消</button></form>:<><button className="ai-session-title" title={s.title} disabled={running||loading||trash} aria-pressed={session===s.id} onClick={()=>void openSession(s.id)}>{s.title}</button><div className="ai-session-actions">{trash?<button disabled={running||loading} aria-label={`恢复 ${s.title}`} onClick={()=>void moveToTrash(s.id,true)}><Undo2 size={13}/></button>:<><button disabled={running||loading} aria-label={`重命名 ${s.title}`} onClick={()=>{setRenaming(s.id);setTitle(s.title);}}><Pencil size={13}/></button><button disabled={running||loading} aria-label={`删除 ${s.title}`} onClick={()=>void moveToTrash(s.id)}><Trash2 size={13}/></button></>}</div></>}
      </div>)}{!sessions.length && <span>{trash?'回收站为空':'对话会保存在这台电脑'}</span>}</div>
      <button className="text-button" onClick={onSettings}>模型设置</button>
    </aside>
    <div className="ai-main"><div className="ai-heading"><button className="icon-button" aria-label="对话历史" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(!historyOpen)}><PanelLeft size={18}/></button><span>AI 助手</span>{accountControl}<p>{desktop?'微信资料 · 本机已导入范围':'网页预览 · 需在桌面应用使用'}</p><button className="text-button" onClick={onSettings}>设置模型</button></div>
      <div className="ai-transcript" ref={scroll} onScroll={()=>{const el=scroll.current;if(el){follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<100;if(follow.current)setUnread(false);}}}>
        {!turns.length && !loading && <div className="ai-welcome"><span className="ai-eyebrow">你的记录，随时问。</span><h2>今天干了啥</h2><p>找一句话、一份文件，或把一天的事情理清楚。<br/>搜索、查看原文、接着追问，都在这里。</p><div className="ai-examples">{aiCapabilities.slice(0,3).map(item=><button key={item.label} onClick={()=>draft(item.prompt)}><span><strong>{item.label}</strong><small>{item.description}</small></span><ArrowUpRight size={16}/></button>)}</div><div className="ai-data-scope"><span>当前数据来源</span><strong>微信聊天 · 收藏 · 朋友圈</strong><small>仅限已导入内容。电脑活动记录尚未接入。</small></div></div>}
        {loading && <p role="status">正在读取对话…</p>}
        {turns.map(turn=><AiTurnView key={turn.id} turn={turn} running={running} started={turn.result.state==='running'?timing.started:0} lastActivity={turn.result.state==='running'?timing.last:0} activity={timing.activity} onCitation={onCitation} onAsk={draft} onSave={save} onCopy={copy}/>)}
      </div>
      <div className="ai-compose-wrap">{workspaceError && <div className="ai-workspace-error" role="alert"><span>{workspaceError}。将自动重试，当前输入会保留。</span><button disabled={running||loading} onClick={()=>setWorkspaceRetry(n=>n+1)}>重试连接资料库</button></div>}{notice && <p className={notice.error?'ai-error':'ai-notice'} role={notice.error?'alert':'status'}>{notice.text}{deleted && !notice.error && <button onClick={()=>void moveToTrash(deleted,true)}>撤销删除</button>}<button aria-label="关闭提示" onClick={()=>setNotice(null)}>×</button></p>}
        {unread && <button className="ai-latest" onClick={()=>{follow.current=true;setUnread(false);scroll.current?.scrollTo({top:scroll.current.scrollHeight});}}><ChevronDown size={14}/>查看最新回答</button>}
        {pendingDraft && <div className="ai-pending-draft" role="status"><span>当前输入已保留。新问题：{pendingDraft.text}</span><button onClick={()=>{editor.change(pendingDraft);focusDraft(pendingDraft.text);setPendingDraft(null);}}>替换输入</button><button onClick={()=>setPendingDraft(null)}>保留当前输入</button></div>}
        <div className="ai-compose-tools"><button aria-expanded={capabilitiesOpen} onClick={()=>setCapabilitiesOpen(!capabilitiesOpen)}>所有能力<ChevronDown size={13}/></button><AiScopePicker scope={scope} account={account} onChange={range=>editor.change({...editor.draft,scope:range})} disabled={loading||!editor.ready||!desktop}/><button className="ai-current-model" title="切换或配置模型" onClick={onSettings}>{model||'设置模型'}</button></div>
        {selection && <div className="ai-selection">已关联{selection.record_id?'所选原文':'所选查询'}<button onClick={()=>editor.change({...editor.draft,selection:undefined})}>移除关联</button></div>}
        {capabilitiesOpen && <div className="ai-capabilities" aria-label="所有 AI 能力">{aiCapabilities.map(item=><button key={item.label} onClick={()=>{draft(item.prompt);setCapabilitiesOpen(false);}}><strong>{item.label}</strong><small>{item.description}</small></button>)}<p>AI 可读取聊天及 PDF/TXT/Markdown 正文；首次读取原件需确认微信账号。暂不支持扫描件 OCR、Office 正文、图片理解和语音转写。</p></div>}
        {!model && <p className="ai-note">首次使用请先<button className="text-button" onClick={onSettings}>设置模型 API</button></p>}
        <form className="ai-compose" onSubmit={e=>{e.preventDefault();void send();}}><textarea ref={composer} aria-label="发送给 AI 的任务" disabled={loading||(!editor.ready&&desktop)} placeholder={running?'可以先写下一个问题…':'搜索记录中的任何内容，或问问「今天干了啥」'} value={prompt} maxLength={6000} rows={2} onBlur={()=>void editor.flush().catch(()=>{})} onChange={e=>editor.change({...editor.draft,text:e.target.value})} onKeyDown={e=>{if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode!==229){e.preventDefault();void send();}}}/>
          {running?<button key="stop" type="button" aria-label="停止任务" onClick={event=>{event.preventDefault();void stop();}}><Square size={16}/></button>:<button key="send" type="submit" aria-label="发送任务" disabled={!desktop || !!workspaceError || !editor.ready || !prompt.trim() || loading}><ArrowUp size={19}/></button>}
        </form><div className="ai-compose-meta"><span>{desktop?editor.status:'网页预览不保存草稿'}</span><span>{prompt.length>5000?`${prompt.length} / 6000`:'Enter 发送 · Shift + Enter 换行'}</span></div><p className="ai-footnote">相关片段会发送至你设置的模型服务</p>
      </div>
    </div>
    {source && active && <AiSourceReader key={source} id={source} onClose={()=>setSource(null)} onAsk={(text,reference)=>{draft(text,reference);setSource(null);}} disabled={running}/>}
  </section>;
}
