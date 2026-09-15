import {beforeEach,expect,it,vi} from 'vitest';
import type {ContentRecord} from '../domain/types';
vi.mock('../services/backend',()=>({backend:{conversations:vi.fn(async()=>[{account_id:'demo',conversation_id:'group',name:'人工群',category:'group',count:300,last_at:'2026-09-11T00:00:00Z',preview:''}]),query:vi.fn(),stats:vi.fn(async()=>({total:300,saved:0,wechat:0,demo:300}))}}));
import {backend} from '../services/backend';
import {useLibrary} from './library';
const rows=(start:number,count:number):ContentRecord[]=>Array.from({length:count},(_,n)=>({id:`authored-${start-n}`,source:'demo',account_id:'demo',stream_id:'test',saved:false,record:{source_id:String(start-n),conversation_id:'group',conversation_name:'人工群',kind:'text',title:'',text:'人工消息',occurred_at:new Date(Date.UTC(2026,8,11)+(start-n)*1000).toISOString()}}));
beforeEach(async()=>{
  vi.mocked(backend.query).mockReset().mockResolvedValue({records:rows(180,60),total:180});
  useLibrary.getState().setCategory('group');await useLibrary.getState().refresh();
  vi.mocked(backend.query).mockClear();
});
it('loads history once and merges a simultaneous live refresh without duplicates',async()=>{
  let release!:(page:{records:ContentRecord[];total:number})=>void;
  vi.mocked(backend.query).mockImplementation(query=>query.before_id ? new Promise(resolve=>{release=resolve;}) : Promise.resolve({records:rows(183,60),total:183}));
  const first=useLibrary.getState().loadOlder();const second=useLibrary.getState().loadOlder();expect(first).toBe(second);
  await useLibrary.getState().refresh(true);
  release({records:rows(120,60),total:180});await first;
  const page=useLibrary.getState().page;
  expect(page.records).toHaveLength(123);expect(new Set(page.records.map(r=>r.id)).size).toBe(123);
  expect(page.records[0].id).toBe('authored-183');expect(page.records.at(-1)?.id).toBe('authored-61');
  expect(backend.query).toHaveBeenCalledWith(expect.objectContaining({before_id:'authored-121',account_id:'demo',conversation_id:'group',offset:0}));
});
it('discards history requested before a conversation change',async()=>{
  let release!:(page:{records:ContentRecord[];total:number})=>void;
  vi.mocked(backend.query).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const old=useLibrary.getState().loadOlder();useLibrary.getState().setCategory('private');await useLibrary.getState().refresh();
  release({records:rows(120,60),total:180});await old;
  expect(useLibrary.getState().page.records).toHaveLength(0);expect(useLibrary.getState().loadingOlder).toBe(false);
});
it('a failed history load retains visible messages and can retry',async()=>{
  vi.mocked(backend.query).mockRejectedValueOnce(new Error('人工失败')).mockResolvedValueOnce({records:rows(120,20),total:80});
  await useLibrary.getState().loadOlder();expect(useLibrary.getState().page.records).toHaveLength(60);expect(useLibrary.getState().historyError).toBe('人工失败');
  await useLibrary.getState().loadOlder();expect(useLibrary.getState().page.records).toHaveLength(80);expect(useLibrary.getState().historyError).toBeNull();expect(useLibrary.getState().historyDone).toBe(true);
});
it('bridges more than one page of arriving messages before merging history',async()=>{
  vi.mocked(backend.query).mockImplementation(async query=>({records:query.before_id==='authored-241' ? rows(240,60) : query.before_id==='authored-181' ? rows(180,60) : rows(300,60),total:300}));
  await useLibrary.getState().refresh(true);
  const page=useLibrary.getState().page;expect(page.records).toHaveLength(180);expect(page.records[0].id).toBe('authored-300');expect(page.records.at(-1)?.id).toBe('authored-121');
});

it('enables history again when background import fills older records',async()=>{
  useLibrary.setState({historyDone:true});
  vi.mocked(backend.query).mockResolvedValue({records:rows(180,60),total:240});
  await useLibrary.getState().refresh(true);
  expect(useLibrary.getState().historyDone).toBe(false);
});
