import {expect,it} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AiResultBlock} from './ai';
import {mergeDocumentSearchBlocks} from './aiDocumentSearch';
import {AiDocumentSearchResults} from '../components/AiDocumentSearchResults';
const record={id:'authored-file',conversation_name:'人工资料群',sender:'人工成员',occurred_at:'',text:'人工文件',title:'没有关键词.pdf'};
const first:AiResultBlock={id:'first',action:'search_documents',title:'附件正文搜索',data:{search_key:'authored-query',query:'预算',total_candidates:3,documents:[{record,status:'matched',start_page:1,start_offset:0,pages:[{page:1,start:0,end:6,text:'人工预算 <script>'}],scanned_pages:[1],has_more:true}],search_coverage:{attempted_records:1,matched_records:1,unavailable_records:0,records_with_empty_pages:0},next_query:{page:2}}};
it('keeps all file batches in one search result and binds continuation to the newest block',()=>{
  const next:AiResultBlock={...first,id:'second',data:{...first.data,documents:[{record:{...record,id:'other'},status:'unavailable',start_page:1,start_offset:0}],next_query:{before_id:'other'}}};
  const merged=mergeDocumentSearchBlocks([first,first,next]);expect(merged).toHaveLength(1);expect(merged[0].data.documents).toHaveLength(2);expect(merged[0].id).toBe('second');expect(merged[0].data.next_query).toEqual({before_id:'other'});
  expect(mergeDocumentSearchBlocks([first,{...next,data:{...next.data,search_key:'different-scope'}}])).toHaveLength(2);
});
it('shows page evidence and coverage limits without executing source HTML',()=>{
  const html=renderToStaticMarkup(createElement(AiDocumentSearchResults,{block:first,runId:'run',onSource:()=>{},onAsk:()=>{},disabled:false}));
  expect(html).toContain('候选 3 条文件记录');expect(html).toContain('不能代表全部文件已检索');expect(html).toContain('人工预算 &lt;script&gt;');expect(html).not.toContain('<script>');expect(html).toContain('继续搜索正文');
});
