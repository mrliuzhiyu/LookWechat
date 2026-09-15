import {useEffect,useRef,useState} from 'react';
import {ArrowUp,Square,Plus,Download,ArrowUpRight,PanelLeft,Search,Copy,RotateCcw,ChevronDown} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {backend,desktop} from '../services/backend';
import {applyAiEvent,emptyAiResult,aiCapabilities,type AiSession,type AiTurn,type Citation,type AiSelection} from '../domain/ai';
import {errorMessage} from '../stores/library';
import {AiResults} from './AiResults';
import {AiSourceReader} from './AiSourceReader';

export function AiAnswer({text,citations,onCitation}:{text:string;citations:Citation[];onCitation:(id:string)=>void}){
  const source=new Map(citations.map(c=>[c.id,c]));
  const markdown=text.replace(/\[\[record:([a-zA-Z0-9_-]+)\]\]/g,(_,id:string)=>source.has(id)?`[来源](#record-${id})`:'[来源未核实]');
  return <div className="ai-answer"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
    img:()=>null,
    a:({href,children})=>{const id=href?.startsWith('#record-')?href.slice(8):'';return source.has(id)?<button className="ai-citation" title={source.get(id)?.conversation_name} onClick={()=>onCitation(id)}>{children}<ArrowUpRight size={12}/></button>:<span>{children}</span>;},
  }}>{markdown}</Markdown></div>;
}
export function AiPage({active,onSettings}:{active:boolean;onSettings:()=>void}){
  const [sessions,setSessions]=useState<AiSession[]>([]);const [session,setSession]=useState<string|null>(null);
  const [turns,setTurns]=useState<AiTurn[]>([]);const [prompt,setPrompt]=useState('');
  const [running,setRunning]=useState(false);const [loading,setLoading]=useState(false);const [notice,setNotice]=useState('');
  const current=useRef<string|null>(null);const selected=useRef<string|null>(null);const revision=useRef(0);
  const alive=useRef(true);const scroll=useRef<HTMLDivElement>(null);const follow=useRef(true);
  const [hasModel,setHasModel]=useState(false);
  const [source,setSource]=useState<string|null>(null);const [historyOpen,setHistoryOpen]=useState(false);
  const [historySearch,setHistorySearch]=useState('');const [capabilitiesOpen,setCapabilitiesOpen]=useState(false);
  const [unread,setUnread]=useState(false);const composer=useRef<HTMLTextAreaElement>(null);
  const [selection,setSelection]=useState<AiSelection|undefined>();
  function onCitation(id:string){follow.current=false;setSource(id);}
  function draft(text:string,reference?:AiSelection){setPrompt(text);setSelection(reference);composer.current?.focus();}
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;revision.current++;if(current.current)void backend.aiCancel(current.current);};},[]);
  useEffect(()=>{
    if(!active)return;let valid=true;
    void backend.aiSettings().then(s=>{if(valid)setHasModel(!!s.model);}).catch(e=>{if(valid)setNotice(errorMessage(e));});
    if(!current.current)void backend.aiSessions().then(list=>{if(valid){setSessions(list);if(selected.current && !list.some(s=>s.id===selected.current)){setTurns([]);setSession(null);selected.current=null;revision.current++;}}}).catch(e=>{if(valid){setNotice(errorMessage(e));setSessions([]);setTurns([]);setSession(null);selected.current=null;revision.current++;}});
    return()=>{valid=false;};
  },[active]);
  useEffect(()=>{if(follow.current && scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;else if(running)setUnread(true);},[turns,active,running]);
  useEffect(()=>{if(!active)setSource(null);},[active]);
  useEffect(()=>{if(!active)return;const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();composer.current?.focus();}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[active]);
  async function openSession(id:string){
    if(current.current)return;const v=++revision.current;selected.current=id;setSession(id);setTurns([]);setNotice('');setLoading(true);setSource(null);setHistoryOpen(false);setUnread(false);setSelection(undefined);
    try{const list=await backend.aiTurns(id);if(v===revision.current && alive.current){setTurns(list);follow.current=true;}}
    catch(e){if(v===revision.current && alive.current)setNotice(errorMessage(e));}
    finally{if(v===revision.current && alive.current)setLoading(false);}
  }
  function newSession(){if(current.current)return;revision.current++;selected.current=null;setSession(null);setTurns([]);setLoading(false);setNotice('');setSource(null);setHistoryOpen(false);setUnread(false);setSelection(undefined);follow.current=true;composer.current?.focus();}
  async function send(){
    if(current.current || loading || !prompt.trim() || !desktop)return;
    if(!hasModel){onSettings();return;}
    const text=prompt.trim();const id=crypto.randomUUID();current.current=id;revision.current++;
    setRunning(true);setPrompt('');setSelection(undefined);setNotice('');setUnread(false);follow.current=true;
    setTurns(old=>[...old,{id,prompt:text,result:emptyAiResult()}]);
    try{
      const result=await backend.aiRun({runId:id,sessionId:selected.current,prompt:text,selection},event=>{
        if(!alive.current || current.current!==id)return;
        if(event.type==='started'){selected.current=event.session_id;setSession(event.session_id);}
        else setTurns(old=>old.map(t=>t.id===id?{...t,result:applyAiEvent(t.result,event)}:t));
      });
      if(alive.current && current.current===id)setTurns(old=>old.map(t=>t.id===id?{...t,result}:t));
    }catch(e){if(alive.current)setTurns(old=>old.map(t=>t.id===id?{...t,result:{...t.result,state:'failed',error:errorMessage(e)}}:t));}
    finally{
      if(current.current===id)current.current=null;
      if(alive.current){setRunning(false);void backend.aiSessions().then(list=>{if(alive.current)setSessions(list);}).catch(()=>{});}
    }
  }
  async function stop(){const id=current.current;if(!id)return;try{await backend.aiCancel(id);}catch(e){setNotice(errorMessage(e));}}
  async function save(runId:string,artifactId:string){if(!session)return;try{if(await backend.aiExport(session,runId,artifactId))setNotice('文件已保存');}catch(e){setNotice(errorMessage(e));}}
  async function copy(text:string){try{await navigator.clipboard.writeText(text);setNotice('已复制回答');}catch{setNotice('复制失败，可以直接选择回答文字复制');}}
  return <section className={`ai-page ${historyOpen?'ai-history-open':''} ${source?'ai-has-source':''}`} aria-label="AI 助手">
    <aside className="ai-sidebar"><button className="ai-new" disabled={running} onClick={newSession}><Plus size={17}/>新建对话</button><p>最近对话</p>
      <label className="ai-history-search"><Search size={14}/><input aria-label="搜索历史对话" placeholder="搜索对话" value={historySearch} onChange={e=>setHistorySearch(e.target.value)}/></label>
      <div className="ai-sessions">{sessions.filter(s=>s.title.toLocaleLowerCase().includes(historySearch.toLocaleLowerCase())).map(s=><button key={s.id} title={s.title} disabled={running} aria-pressed={session===s.id} onClick={()=>void openSession(s.id)}>{s.title}</button>)}{!sessions.length && <span>对话会保存在这台电脑</span>}</div>
      <button className="text-button" onClick={onSettings}>模型设置</button>
    </aside>
    <div className="ai-main"><div className="ai-heading"><button className="icon-button" aria-label="对话历史" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(!historyOpen)}><PanelLeft size={18}/></button><span>AI 助手</span><p>{desktop?'微信资料 · 本机已导入范围':'网页预览 · 需在桌面应用使用'}</p><button className="text-button" onClick={onSettings}>设置模型</button></div>
      <div className="ai-transcript" ref={scroll} onScroll={()=>{const el=scroll.current;if(el){follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<100;if(follow.current)setUnread(false);}}}>
        {!turns.length && !loading && <div className="ai-welcome"><span className="ai-eyebrow">你的记录，随时问。</span><h2>今天干了啥</h2><p>找一句话、一份文件，或把一天的事情理清楚。<br/>搜索、查看原文、接着追问，都在这里。</p><div className="ai-examples">{aiCapabilities.slice(0,3).map(item=><button key={item.label} onClick={()=>draft(item.prompt)}><span><strong>{item.label}</strong><small>{item.description}</small></span><ArrowUpRight size={16}/></button>)}</div><div className="ai-data-scope"><span>当前数据来源</span><strong>微信聊天 · 收藏 · 朋友圈</strong><small>仅限已导入内容。电脑活动记录尚未接入。</small></div></div>}
        {loading && <p role="status">正在读取对话…</p>}
        {turns.map(turn=><section className="ai-turn" key={turn.id}><div className="ai-question">{turn.prompt}</div>
          {!!turn.result.steps.length && <details className="ai-steps"><summary>{turn.result.state==='running'?turn.result.steps.at(-1):`处理过程 · ${turn.result.steps.length} 条记录`}</summary><ol>{turn.result.steps.map((step,i)=><li key={i}>{step}</li>)}</ol></details>}
          <AiAnswer text={turn.result.text} citations={turn.result.citations} onCitation={onCitation}/>
          {(turn.result.blocks??[]).map(block=><AiResults key={block.id} block={block} runId={turn.id} onSource={onCitation} onAsk={draft} disabled={running}/>)}
          {turn.result.state==='running' && !turn.result.text && <p className="ai-wait" role="status">{turn.result.steps.at(-1)||'正在准备任务…'}</p>}
          {turn.result.error && <p className="ai-error" role="alert">{turn.result.error}</p>}
          {['cancelled','interrupted'].includes(turn.result.state) && !turn.result.error && <p className="ai-note">{turn.result.state==='cancelled'?'任务已停止':'上次任务已中断'} · 已有结果保留</p>}
          {!!turn.result.citations.length && <details className="ai-sources"><summary>检索来源 · {turn.result.citations.length} 条</summary>{turn.result.citations.map(c=><button key={c.id} onClick={()=>onCitation(c.id)}><strong>{c.conversation_name} · {c.sender}</strong><time>{c.occurred_at?new Date(c.occurred_at).toLocaleString():'时间未识别'}</time><span>{c.text}</span></button>)}</details>}
          {turn.result.artifacts.map(a=><div className="ai-artifact" key={a.id}><span>{a.title}<small>Markdown 文件</small></span><button disabled={turn.result.state==='running'} onClick={()=>void save(turn.id,a.id)}><Download size={16}/>保存文件</button><details><summary>预览内容</summary><AiAnswer text={a.content} citations={turn.result.citations} onCitation={onCitation}/></details></div>)}
          {turn.result.state==='completed' && <p className="ai-usage">已完成{turn.result.input_tokens+turn.result.output_tokens>0?` · 输入 ${turn.result.input_tokens.toLocaleString()} / 输出 ${turn.result.output_tokens.toLocaleString()} tokens`:''}</p>}
          {turn.result.state!=='running' && <div className="ai-turn-actions">{turn.result.text && <button onClick={()=>void copy(turn.result.text)}><Copy size={13}/>复制回答</button>}<button disabled={running} onClick={()=>draft(turn.prompt)}><RotateCcw size={13}/>{turn.result.state==='failed'?'编辑后重试':'再次提问'}</button></div>}
        </section>)}
      </div>
      <div className="ai-compose-wrap">{notice && <p className="ai-error" role="alert">{notice}</p>}
        {unread && <button className="ai-latest" onClick={()=>{follow.current=true;setUnread(false);scroll.current?.scrollTo({top:scroll.current.scrollHeight});}}><ChevronDown size={14}/>查看最新回答</button>}
        <div className="ai-compose-tools"><button aria-expanded={capabilitiesOpen} onClick={()=>setCapabilitiesOpen(!capabilitiesOpen)}>所有能力<ChevronDown size={13}/></button><span>查找、阅读、整理、生成</span></div>
        {selection && <div className="ai-selection">已关联{selection.record_id?'所选原文':'所选查询'}<button onClick={()=>setSelection(undefined)}>移除关联</button></div>}
        {capabilitiesOpen && <div className="ai-capabilities" aria-label="所有 AI 能力">{aiCapabilities.map(item=><button key={item.label} onClick={()=>{draft(item.prompt);setCapabilitiesOpen(false);}}><strong>{item.label}</strong><small>{item.description}</small></button>)}<p>AI 可读取文字及附件元信息；图片、音视频和文档预览供你查看，目前不提供媒体理解或附件正文分析。</p></div>}
        {!hasModel && <p className="ai-note">首次使用请先<button className="text-button" onClick={onSettings}>设置模型 API</button></p>}
        <form className="ai-compose" onSubmit={e=>{e.preventDefault();void send();}}><textarea ref={composer} aria-label="发送给 AI 的任务" placeholder={running?'可以先写下一个问题…':'搜索记录中的任何内容，或问问「今天干了啥」'} value={prompt} maxLength={6000} rows={2} onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
          {running?<button type="button" aria-label="停止任务" onClick={()=>void stop()}><Square size={16}/></button>:<button type="submit" aria-label="发送任务" disabled={!desktop || !prompt.trim() || loading}><ArrowUp size={19}/></button>}
        </form><p className="ai-footnote">相关片段会发送至你设置的模型服务 · Enter 发送，Shift + Enter 换行</p>
      </div>
    </div>
    {source && active && <AiSourceReader key={source} id={source} onClose={()=>setSource(null)} onAsk={(text,reference)=>{draft(text,reference);setSource(null);}} disabled={running}/>}
  </section>;
}
