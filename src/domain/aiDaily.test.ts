import {expect,it} from 'vitest';
import {mergeDailyBlocks} from './aiDaily';
import type {AiResultBlock} from './ai';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement} from 'react';
import {AiResults} from '../components/AiResults';

const row=(id:string)=>({id,conversation_name:'人工群',sender:'人工成员',text:'人工消息',occurred_at:''});
const first:AiResultBlock={id:'first',action:'review_day',title:'当天记录与覆盖范围',data:{snapshot_id:'authored',records:[row('one')],coverage:{total_records:3,read_records:1,unread_records:2,captured_records:3,snapshot_capped:false,self_records:0,other_records:1,unknown_sender_records:0,conversations_read:1,excerpt_records:0,uninterpreted_media_records:0,unknown_time_records:2,snapshot_at:''},next_query:{offset:1}}};
it('merges pages by snapshot while retaining the newest bound continuation',()=>{
  const second:AiResultBlock={...first,id:'second',data:{...first.data,records:[row('one'),row('two')],coverage:{...first.data.coverage!,read_records:2,unread_records:1},next_query:{offset:2}}};
  const search:AiResultBlock={id:'search',action:'search',title:'查找',data:{records:[row('one')]}};
  const merged=mergeDailyBlocks([first,search,second]);
  expect(merged).toHaveLength(2);expect(merged[0].id).toBe('second');expect(merged[0].data.records).toHaveLength(2);
  expect(merged[0].data.coverage?.read_records).toBe(2);expect(merged[0].data.next_query).toEqual({offset:2});
  expect(mergeDailyBlocks([first,{...second,data:{...second.data,snapshot_id:'changed'}}])).toHaveLength(2);
});
it('shows measured unread counts and limitations independently of generated text',()=>{
  const html=renderToStaticMarkup(createElement(AiResults,{block:first,runId:'authored-run',onSource:()=>{},onAsk:()=>{},disabled:false}));
  expect(html).toContain('本轮已读 1 / 3 条');expect(html).toContain('仍有 2 条未读');
  expect(html).toContain('无法归入当天');expect(html).toContain('继续回顾');expect(html).not.toContain('已返回全部聊天片段');
});
it('does not rewind continuation or coverage when an earlier page arrives again',()=>{
  const last:AiResultBlock={...first,id:'last',data:{...first.data,end_offset:3,next_query:undefined,coverage:{...first.data.coverage!,read_records:3,unread_records:0}}};
  const repeated={...first,data:{...first.data,end_offset:1}};
  const block=mergeDailyBlocks([first,last,repeated])[0];
  expect(block.id).toBe('last');expect(block.data.next_query).toBeUndefined();expect(block.data.coverage?.read_records).toBe(3);
});
