import {beforeEach,expect,it,vi} from 'vitest';
import type {ContentRecord,Page,Query} from '../domain/types';
import {compareRecords,feedKey} from '../domain/message-pages';
vi.mock('../services/backend',()=>({backend:{query:vi.fn(),stats:vi.fn(async()=>({total:180,saved:0,wechat:0,demo:180})),conversations:vi.fn(async()=>[])}}));
import {backend} from '../services/backend';
import {useLibrary} from './library';
const row=(n:number):ContentRecord=>({id:`authored-${n}`,source:'demo',account_id:'demo',stream_id:'test',saved:true,record:{source_id:String(n),conversation_id:'test',conversation_name:'人工资料',kind:'image',title:'人工图片',text:'',occurred_at:new Date(Date.UTC(2026,8,14)+n*1000).toISOString(),details:{asset_key:`asset-${n}`}}});
let data:ContentRecord[];
const query=async(q:Query):Promise<Page>=>{
  const sorted=[...data].sort(compareRecords),seen=new Set<string>();
  const all=sorted.filter(r=>{const key=feedKey(r,q.view);if(seen.has(key))return false;seen.add(key);return true;});
  const filtered=q.before_id ? all.filter(r=>Date.parse(r.record.occurred_at)<Date.parse(q.before_at!) || (r.record.occurred_at===q.before_at && r.id>q.before_id!)) : all;
  return {records:filtered.slice(q.offset,q.offset+q.limit),total:all.length};
};
beforeEach(async()=>{
  data=Array.from({length:180},(_,i)=>row(i+1));
  vi.mocked(backend.query).mockReset().mockImplementation(query);
  useLibrary.getState().setView('materials');await useLibrary.getState().refresh();
});
it('loads once per cursor and retries failures without losing the open range',async()=>{
  let release!:(page:Page)=>void;
  const expected=await query({...{text:'',kind:'',source:'',saved_only:false,offset:0,limit:60},before_id:'authored-121',before_at:row(121).record.occurred_at});
  vi.mocked(backend.query).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const first=useLibrary.getState().loadMore();expect(useLibrary.getState().loadMore()).toBe(first);
  release(expected);await first;expect(useLibrary.getState().page.records).toHaveLength(120);
  vi.mocked(backend.query).mockRejectedValueOnce(new Error('人工断线'));
  await useLibrary.getState().loadMore();expect(useLibrary.getState().moreError).toBe('人工断线');expect(useLibrary.getState().page.records).toHaveLength(120);
  await useLibrary.getState().loadMore();expect(useLibrary.getState().page.records).toHaveLength(180);expect(useLibrary.getState().feedDone).toBe(true);
});
it('reconciles additions, removed favorites and recovered metadata throughout the opened range',async()=>{
  useLibrary.getState().setView('saved');await useLibrary.getState().refresh();await useLibrary.getState().loadMore();
  data=data.filter(r=>r.id!=='authored-100').map(r=>r.id==='authored-80' ? {...r,record:{...r.record,title:'人工恢复完成'}} : r);
  data.push(row(181),row(182));
  await useLibrary.getState().refresh(true);
  const page=useLibrary.getState().page;expect(page.records).toHaveLength(121);expect(page.records.at(-1)?.id).toBe('authored-61');
  expect(page.records.find(r=>r.id==='authored-80')?.record.title).toBe('人工恢复完成');expect(page.records.some(r=>r.id==='authored-100')).toBe(false);
});
it('keeps a single asset and its selection when a newer share becomes representative',async()=>{
  useLibrary.getState().select('authored-150');
  const duplicate=row(181);duplicate.record.details!.asset_key='asset-150';data.push(duplicate);
  await useLibrary.getState().refresh(true);
  expect(useLibrary.getState().selected).toBe('authored-181');
  expect(useLibrary.getState().page.records.filter(r=>r.record.details?.asset_key==='asset-150')).toHaveLength(1);
});
it('refresh waits for an outstanding load before reconciling its stale metadata',async()=>{
  let release!:(page:Page)=>void;
  const snapshot=await query({text:'',kind:'',source:'',saved_only:false,offset:0,limit:60,before_id:'authored-121',before_at:row(121).record.occurred_at});
  vi.mocked(backend.query).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const more=useLibrary.getState().loadMore();
  data=data.map(r=>r.id==='authored-80' ? {...r,record:{...r.record,title:'新状态'}} : r);
  const refresh=useLibrary.getState().refresh(true);release(snapshot);await Promise.all([more,refresh]);
  expect(useLibrary.getState().page.records).toHaveLength(120);expect(useLibrary.getState().page.records.find(r=>r.id==='authored-80')?.record.title).toBe('新状态');
});
it('a load queued during refresh continues from its new tail without deadlock',async()=>{
  let release!:(page:Page)=>void;
  data.push(row(181));const snapshot=await query({text:'',kind:'',source:'',saved_only:false,offset:0,limit:60});
  vi.mocked(backend.query).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const refresh=useLibrary.getState().refresh(true),more=useLibrary.getState().loadMore();release(snapshot);await Promise.all([refresh,more]);
  expect(useLibrary.getState().page.records).toHaveLength(121);expect(useLibrary.getState().page.records.at(-1)?.id).toBe('authored-61');
});
it('drops an old load immediately after filters change',async()=>{
  let release!:(page:Page)=>void;
  vi.mocked(backend.query).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const more=useLibrary.getState().loadMore();useLibrary.getState().setKind('video');expect(useLibrary.getState().page.records).toHaveLength(0);
  data=[];await useLibrary.getState().refresh();release({records:[row(1)],total:180});await more;
  expect(useLibrary.getState().page.records).toHaveLength(0);expect(useLibrary.getState().loadingMore).toBe(false);
});
