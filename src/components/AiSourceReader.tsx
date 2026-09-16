import {useEffect,useRef,useState} from 'react';
import {X,ArrowLeft} from 'lucide-react';
import {backend} from '../services/backend';
import {aiTime,type AiSelection} from '../domain/ai';
import type {ContentRecord,Page} from '../domain/types';
import {errorMessage} from '../stores/library';
import {RichMessage} from './RichMessage';
import {DocumentPreview,DocumentViewer} from './Documents';
import {ImageThumb,isPicture,RecordImageViewer} from './Media';
import {MediaTile,playable,PlaybackViewer} from './Playback';

export function AiSourceReader({id,onClose,onAsk,disabled}:{id:string;onClose:()=>void;onAsk:(text:string,selection?:AiSelection)=>void;disabled:boolean}){
  const [row,setRow]=useState<ContentRecord|null>(null);
  const [page,setPage]=useState<Page|null>(null);
  const [mode,setMode]=useState<'record'|'context'|'sources'>('record');
  const [selected,setSelected]=useState<ContentRecord|null>(null);
  const [error,setError]=useState('');const [loading,setLoading]=useState(true);const [attempt,setAttempt]=useState(0);
  const [visible,setVisible]=useState(60);const anchor=useRef<HTMLElement>(null);
  const close=useRef<HTMLButtonElement>(null);
  useEffect(()=>{const previous=document.activeElement as HTMLElement|null;close.current?.focus();return()=>{if(previous?.isConnected)previous.focus();};},[]);
  useEffect(()=>{
    let valid=true;setLoading(true);setError('');setRow(null);setPage(null);setSelected(null);setVisible(60);
    void (async()=>{
      const anchor=await backend.aiRecord(id);
      const result=mode==='record'?null:await backend.aiSourcePage(id,mode);
      if(valid){setRow(anchor);setPage(result);}
    })().catch(e=>{if(valid)setError(errorMessage(e));}).finally(()=>{if(valid)setLoading(false);});
    return()=>{valid=false;};
  },[id,mode,attempt]);
  useEffect(()=>{if(mode==='context' && page)anchor.current?.scrollIntoView({block:'center'});},[page,mode]);
  return <aside className="ai-inspector" aria-label="对话内来源" onKeyDown={e=>{if(e.key==='Escape'&&!selected){e.stopPropagation();onClose();}}}>
    <header><div><small>来源阅读</small><strong>{row?.record.conversation_name||'查看记录'}</strong></div><button ref={close} className="icon-button" aria-label="关闭来源" onClick={onClose}><X size={18}/></button></header>
    <nav aria-label="来源视图">{([['record','原文'],['context','前后消息'],['sources','分享出处']] as const).map(([key,label])=><button key={key} aria-pressed={mode===key} onClick={()=>setMode(key)}>{label}</button>)}</nav>
    <div className="ai-inspector-body">
      {loading && <p role="status">正在读取来源…</p>}
      {error && <p role="alert">{error}<button className="text-button" onClick={()=>setAttempt(x=>x+1)}>重新读取</button></p>}
      {row && !loading && <>{mode!=='record' && <p className="ai-note">{mode==='context'?'锚点前后各最多 25 条消息':'最多展示 1,000 条已导入分享出处'} · 本次 {page?.records.length??0} 条</p>}
        {(page?.records??[row]).slice(0,visible).map(item=><article ref={item.id===id?anchor:undefined} key={item.id} className={item.id===id?'ai-source-record ai-source-anchor':'ai-source-record'}>
          <div className="ai-result-meta"><strong>{item.record.details?.sender||item.record.conversation_name}</strong><time>{item.record.details?.timestamp_known===false?'时间未识别':aiTime(item.record.occurred_at)}</time></div>
          {isPicture(item)?<button className="ai-source-media" aria-label="查看图片" onClick={()=>setSelected(item)}><ImageThumb row={item}/></button>:playable(item)?<button className="ai-source-media" aria-label="播放媒体" onClick={()=>setSelected(item)}><MediaTile row={item}/></button>:<div className="ai-source-text"><RichMessage row={item} expanded/></div>}
          {item.record.kind==='file' && (mode==='record'?<><DocumentPreview row={item}/><button className="text-button" onClick={()=>void backend.openOriginal(item.id).catch(e=>setError(errorMessage(e)))}>用系统程序打开原件</button></>:<button className="text-button" onClick={()=>setSelected(item)}>阅读文件</button>)}
        </article>)}
        {page && visible<page.records.length && <button className="ai-ask-source" onClick={()=>setVisible(n=>n+60)}>展开更多来源 · 还有 {page.records.length-visible} 条</button>}
        <button className="ai-ask-source" disabled={disabled} onClick={()=>onAsk('请结合选中记录的上下文解释重点，并附来源。',{record_id:id})}>让 AI 解释这条记录</button>
        {row.record.kind==='file' && <button className="ai-ask-source" disabled={disabled} onClick={()=>onAsk('请读取这份文件的正文并总结重点，引用文件来源和页码，说明实际读取范围。',{record_id:id,document:true})}>让 AI 读取文件正文</button>}
      </>}
    </div>
    <footer><button className="text-button" onClick={onClose}><ArrowLeft size={14}/>继续对话</button><span>原件缺失时会显示实际状态</span></footer>
    {selected && (isPicture(selected)?<RecordImageViewer row={selected} onClose={()=>setSelected(null)}/>:playable(selected)?<PlaybackViewer row={selected} onClose={()=>setSelected(null)}/>:<DocumentViewer row={selected} onClose={()=>setSelected(null)}/>)}
  </aside>;
}
