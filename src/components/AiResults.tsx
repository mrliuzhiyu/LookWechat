import {useState} from 'react';
import {ChevronDown,ChevronRight,MessageSquare} from 'lucide-react';
import {aiTime,type AiResultBlock,type AiSelection} from '../domain/ai';
import {AiDocumentSearchResults} from './AiDocumentSearchResults';

export function AiResults({block,runId,onSource,onAsk,disabled}:{block:AiResultBlock;runId:string;onSource:(id:string)=>void;onAsk:(text:string,selection?:AiSelection)=>void;disabled:boolean}){
  const [expanded,setExpanded]=useState(false);
  const rows=block.data.records??(block.data.record?[block.data.record]:[]);
  const conversations=block.data.conversations??[];
  const count=rows.length+conversations.length;
  const coverage=block.data.coverage;
  const daily=block.action==='review_day';
  const shown=expanded?count:5;
  if(block.action==='search_documents')return <AiDocumentSearchResults block={block} runId={runId} onSource={onSource} onAsk={onAsk} disabled={disabled}/>;
  if(block.action==='read_document')return <section className="ai-results ai-document-result" aria-label="文档正文">
    <header><strong>文档正文</strong><span>已扫描 {(block.data.scanned_pages??[]).join('、')} / 共 {block.data.total_pages??'?'} 页</span></header>
    {(block.data.pages??[]).map((part,i)=><details key={i} open={i===0}><summary>第 {part.page} 页 · 字符 {part.start+1}–{part.end}</summary><p className="ai-source-text">{part.text}</p></details>)}
    {!block.data.pages?.length && <p className="ai-note">本批页面未提取到文字或未匹配关键词。这不代表整份文档没有内容。</p>}
    {!!block.data.empty_pages?.length && <p className="ai-note">第 {block.data.empty_pages.join('、')} 页没有可提取文字，可能是扫描图片；未进行 OCR。</p>}
    <footer>{block.data.record_id && <button onClick={()=>onSource(block.data.record_id!)}>查看原文件<ChevronRight size={13}/></button>}
      {!!block.data.next_query && <button disabled={disabled} onClick={()=>onAsk('继续读取这份文档的后续正文，保留查询范围、关键词和原件指纹。',{run_id:runId,block_id:block.id})}>继续读取正文<ChevronRight size={13}/></button>}
      <small>{block.data.scope}</small></footer>
  </section>;
  return <section className="ai-results" aria-label={block.title}>
    <header><strong>{block.title}</strong><span>{coverage?`本轮已读 ${coverage.read_records.toLocaleString()} / ${coverage.total_records.toLocaleString()} 条` : block.data.total!==undefined?`本批 ${count} / 匹配 ${block.data.total.toLocaleString()} 条`:`本批 ${count} 个`}</span></header>
    {coverage && <div className="ai-day-coverage" aria-label="回顾覆盖范围">
      <p>{block.data.date_from?aiTime(block.data.date_from):''} — {block.data.date_until?aiTime(block.data.date_until):''}（不含终点）</p>
      <p><strong>{coverage.total_records===0?'当天没有已导入聊天':coverage.unread_records>0?`仍有 ${coverage.unread_records.toLocaleString()} 条未读`:'已返回全部聊天片段'}</strong><span> · {coverage.conversations_read} 个会话</span></p>
      <p>我发送 {coverage.self_records} · 他人发送 {coverage.other_records} · 身份未知 {coverage.unknown_sender_records}</p>
      <details><summary>查看读取限制</summary>
        <p>快照时间：{aiTime(coverage.snapshot_at)}。统计只包含本轮返回给 AI 的聊天片段；发送者身份不代表引用或转发内容的归属。</p>
        <p>{coverage.excerpt_records} 条长消息仅提供片段；{coverage.uninterpreted_media_records} 条附件或非文字记录尚需另外读取或理解。</p>
        {coverage.unknown_time_records!==null && <p>同账号及会话范围中，另有 {coverage.unknown_time_records} 条记录时间未知，无法归入当天。</p>}
        {coverage.snapshot_capped && <p>本次快照达到容量上限，仅保留 {coverage.captured_records} 条。请缩小会话或时间范围继续。</p>}
        <p>聊天自述不等于执行验证；电脑活动记录尚未接入。跨轮续读重新统计，资料变化时需重新回顾。</p>
      </details>
    </div>}
    {rows.slice(0,shown).map(row=><button className="ai-result-row" key={row.id} onClick={()=>onSource(row.id)}>
      <span className="ai-result-meta">{row.conversation_name || '未命名来源'}{row.sender_role==='self'?' · 我':row.sender?` · ${row.sender}`:''}{row.sender_role==='unknown'?' · 身份待确认':''}<time>{aiTime(row.occurred_at)}</time></span>
      {row.title && <strong>{row.title}</strong>}<span className="ai-result-text">{row.text||'此记录没有可显示的正文'}{row.text_truncated?'…':''}</span><span className="ai-result-open">查看原文 <ChevronRight size={13}/></span>
    </button>)}
    {conversations.slice(0,shown).map(c=><button className="ai-conversation-result" key={c.conversation_id} disabled={disabled} onClick={()=>onAsk(`查看「${c.name}」最近的消息，在这里列出并概括。`,{run_id:runId,block_id:block.id,conversation_id:c.conversation_id})}><MessageSquare size={17}/><span><strong>{c.name||'未命名会话'}</strong><small>{c.count.toLocaleString()} 条已导入消息 · {aiTime(c.last_at)}</small></span><ChevronRight size={14}/></button>)}
    {!count && <p className="ai-note">{daily?'当天没有可回顾的已导入聊天，不代表没有工作。':'这个查询范围内没有找到记录。可以换一个关键词或扩大日期范围。'}</p>}
    <footer>{count>5 && <button onClick={()=>setExpanded(!expanded)}>{expanded?'收起列表':`展开本批全部 ${count} 条`}<ChevronDown size={13}/></button>}
      {block.data.next_query ? <button disabled={disabled} onClick={()=>onAsk(daily?'继续读取这次每日回顾的后续记录，使用关联的续读参数；如资料变化则重新回顾，并说明本轮读取范围。':'继续读取这批结果的后续内容，保留原查询范围。',{run_id:runId,block_id:block.id})}>{daily?'继续回顾':'继续查找'}<ChevronRight size={13}/></button> : (block.data.has_more || block.data.truncated) ? <span>还有未展示内容，可追问缩小范围</span>:null}
      {block.data.scope && <small>{block.data.scope}</small>}
    </footer>
  </section>;
}
