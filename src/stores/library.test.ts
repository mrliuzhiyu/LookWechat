import { it,expect,vi } from 'vitest';
vi.mock('../services/backend',()=>({backend:{conversations:vi.fn(async()=>[{account_id:'demo',conversation_id:'group',name:'测试群',category:'group',count:1,last_at:'2026-09-11T00:00:00Z',preview:''}]),query:vi.fn(async()=>({records:[],total:0})),stats:vi.fn(async()=>({total:1,saved:0,wechat:0,demo:1}))}}));
import { backend } from '../services/backend';
import { useLibrary } from './library';
it('defaults to people and never loads all messages when that category is empty',async()=>{
  expect(useLibrary.getState().category).toBe('private');
  expect(useLibrary.getState().view).toBe('chats');
  await useLibrary.getState().refresh();
  expect(useLibrary.getState().conversations).toHaveLength(0);
  expect(useLibrary.getState().page.total).toBe(0);
  expect(backend.query).not.toHaveBeenCalled();
  useLibrary.getState().setCategory('group');
  await useLibrary.getState().refresh();
  expect(backend.query).toHaveBeenCalledWith(expect.objectContaining({conversation_id:'group',account_id:'demo'}));
  useLibrary.getState().setSearch('旧筛选');
  useLibrary.getState().setView('materials');
  useLibrary.getState().setView('chats');
  expect(useLibrary.getState().search).toBe('');
  expect(useLibrary.getState().category).toBe('private');
});

it('shares startup requests instead of invalidating the first response',async()=>{
  let release!:(value:Awaited<ReturnType<typeof backend.conversations>>)=>void;
  vi.mocked(backend.conversations).mockClear().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  useLibrary.getState().setView('chats');
  const first=useLibrary.getState().refresh();
  const second=useLibrary.getState().refresh(true);
  expect(first).toBe(second);
  expect(backend.conversations).toHaveBeenCalledTimes(1);
  release([]);
  await first;
  expect(useLibrary.getState().loading).toBe(false);
});

it('an older slow response cannot replace a newly selected category',async()=>{
  let release!:(value:Awaited<ReturnType<typeof backend.conversations>>)=>void;
  vi.mocked(backend.conversations).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  useLibrary.getState().setCategory('private');
  const old=useLibrary.getState().refresh();
  useLibrary.getState().setCategory('group');
  await useLibrary.getState().refresh();
  release([]);
  await old;
  expect(useLibrary.getState().conversation?.conversation_id).toBe('group');
  expect(useLibrary.getState().conversations).toHaveLength(1);
});
