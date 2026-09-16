import {ChevronRight} from 'lucide-react';
import {aiTime,type AiResultBlock,type AiSelection} from '../domain/ai';

export function AiDocumentSearchResults({block,runId,onSource,onAsk,disabled}:{block:AiResultBlock;runId:string;onSource:(id:string)=>void;onAsk:(text:string,selection?:AiSelection)=>void;disabled:boolean}){
  const coverage=block.data.search_coverage;
  return <section className="ai-results ai-document-search" aria-label="附件正文搜索">
    <header><strong>正文包含「{block.data.query}」</strong><span>候选 {block.data.total_candidates?.toLocaleString()??'?'} 条文件记录</span></header>
    {coverage && <p className="ai-note">本轮尝试 {coverage.attempted_records} 条 · 命中 {coverage.matched_records} 条 · 读取遇阻 {coverage.unavailable_records} 条<br/>包括部分读取，不能代表全部文件已检索。</p>}
    {(block.data.documents??[]).map((doc,index)=><details className="ai-file-match" key={`${doc.record.id}-${index}`} open={doc.status==='matched'}>
      <summary><strong>{doc.record.title||doc.record.text||'未命名文件'}</strong><span>{doc.status==='matched'?'正文命中':doc.status==='unavailable'?'未能读取':'已扫描部分未匹配'}</span></summary>
      <p className="ai-result-meta">{doc.record.conversation_name} · {aiTime(doc.record.occurred_at)}</p>
      {!!doc.scanned_pages?.length && <p className="ai-note">本批扫描第 {doc.scanned_pages.join('、')} 页 / 共 {doc.total_pages??'?'} 页{doc.has_more?' · 文件尚有后续内容':''}</p>}
      {(doc.pages??[]).map((part,i)=><div key={i}><small>第 {part.page} 页 · 字符 {part.start+1}–{part.end}</small><p className="ai-source-text">{part.text}</p></div>)}
      {!!doc.empty_pages?.length && <p className="ai-note">第 {doc.empty_pages.join('、')} 页没有可提取文字，未执行 OCR。</p>}
      {doc.status==='unavailable' && <p className="ai-note">原件不可用、格式不支持或解析失败等原因可能阻止读取；这不代表文件中没有关键词。</p>}
      <button className="text-button" onClick={()=>onSource(doc.record.id)}>查看原文件与来源<ChevronRight size={13}/></button>
    </details>)}
    {!block.data.documents?.length && <p className="ai-note">这个范围内没有后续候选文件。历史文件、未读取部分和无法读取的文件仍需分别核实。</p>}
    <footer>{!!block.data.next_query && <button disabled={disabled} onClick={()=>onAsk('继续在附件正文中搜索这个关键词，沿用关联查询的范围和续读位置；区分未匹配、未读和无法读取，附文件来源与页码。',{run_id:runId,block_id:block.id})}>继续搜索正文<ChevronRight size={13}/></button>}
      <details><summary>搜索范围与限制</summary><p>{block.data.scope}</p><p>逐个读取 PDF、TXT、Markdown，区分大小写。同一文件的多次分享可能分别计数；来源缺失、扫描件和其他格式不能据此判定没有内容。跨轮重新计数。</p></details>
    </footer>
  </section>;
}
