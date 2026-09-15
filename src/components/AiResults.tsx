import {useState} from 'react';
import {ChevronDown,ChevronRight,MessageSquare} from 'lucide-react';
import {aiTime,type AiResultBlock,type AiSelection} from '../domain/ai';

export function AiResults({block,runId,onSource,onAsk,disabled}:{block:AiResultBlock;runId:string;onSource:(id:string)=>void;onAsk:(text:string,selection?:AiSelection)=>void;disabled:boolean}){
  const [expanded,setExpanded]=useState(false);
  const rows=block.data.records??(block.data.record?[block.data.record]:[]);
  const conversations=block.data.conversations??[];
  const count=rows.length+conversations.length;
  const shown=expanded?count:5;
  return <section className="ai-results" aria-label={block.title}>
    <header><strong>{block.title}</strong><span>{block.data.total!==undefined?`本批 ${count} / 匹配 ${block.data.total.toLocaleString()} 条`:`本批 ${count} 个`}</span></header>
    {rows.slice(0,shown).map(row=><button className="ai-result-row" key={row.id} onClick={()=>onSource(row.id)}>
      <span className="ai-result-meta">{row.conversation_name || '未命名来源'}{row.sender?` · ${row.sender}`:''}<time>{aiTime(row.occurred_at)}</time></span>
      {row.title && <strong>{row.title}</strong>}<span className="ai-result-text">{row.text||'此记录没有可显示的正文'}{row.text_truncated?'…':''}</span><span className="ai-result-open">查看原文 <ChevronRight size={13}/></span>
    </button>)}
    {conversations.slice(0,shown).map(c=><button className="ai-conversation-result" key={c.conversation_id} disabled={disabled} onClick={()=>onAsk(`查看「${c.name}」最近的消息，在这里列出并概括。`,{run_id:runId,block_id:block.id,conversation_id:c.conversation_id})}><MessageSquare size={17}/><span><strong>{c.name||'未命名会话'}</strong><small>{c.count.toLocaleString()} 条已导入消息 · {aiTime(c.last_at)}</small></span><ChevronRight size={14}/></button>)}
    {!count && <p className="ai-note">这个查询范围内没有找到记录。可以换一个关键词或扩大日期范围。</p>}
    <footer>{count>5 && <button onClick={()=>setExpanded(!expanded)}>{expanded?'收起列表':`展开本批全部 ${count} 条`}<ChevronDown size={13}/></button>}
      {block.data.next_query ? <button disabled={disabled} onClick={()=>onAsk('继续读取这批结果的后续内容，保留原查询范围。',{run_id:runId,block_id:block.id})}>继续查找<ChevronRight size={13}/></button> : (block.data.has_more || block.data.truncated) ? <span>还有未展示内容，可追问缩小范围</span>:null}
      {block.data.scope && <small>{block.data.scope}</small>}
    </footer>
  </section>;
}
