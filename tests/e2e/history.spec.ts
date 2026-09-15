import {test,expect} from '@playwright/test';

test('scrolling loads history and preserves the visible bubble through updates and image growth',async({page})=>{
  await page.goto('/');await expect(page.locator('.message')).toHaveCount(2);
  await page.evaluate(async()=>{
    const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name ?? path;
    const {useLibrary}=await import(url('/src/stores/library.ts'));const {backend}=await import(url('/src/services/backend.ts'));
    const sample=useLibrary.getState().page.records.find((r:any)=>r.record.kind==='text');
    const records=Array.from({length:180},(_,i)=>({...sample,id:`history-${String(179-i).padStart(3,'0')}`,record:{...sample.record,text:`人工历史 ${179-i}`,occurred_at:new Date(Date.UTC(2026,8,11,0,0,179-i)).toISOString()}}));
    (window as any).__history={records,calls:0,store:useLibrary};
    backend.query=async(q:any)=>{(window as any).__history.calls++;await new Promise(r=>setTimeout(r,150));const all=(window as any).__history.records;const filtered=q.before_id ? all.filter((r:any)=>Date.parse(r.record.occurred_at)<Date.parse(q.before_at) || (r.record.occurred_at===q.before_at && r.id>q.before_id)) : all;return {records:filtered.slice(0,60),total:all.length};};
    useLibrary.setState({page:{records:records.slice(0,60),total:180},loading:false,historyDone:false});
  });
  await expect(page.locator('.message')).toHaveCount(60);
  await expect(page.getByRole('button',{name:'更早消息',exact:true})).toHaveCount(0);
  const anchor=await page.locator('.messages').evaluate(node=>{
    node.scrollTop=180;node.dispatchEvent(new Event('scroll'));
    const edge=node.getBoundingClientRect().top;const row=[...node.querySelectorAll<HTMLElement>('[data-message-id]')].find(r=>r.getBoundingClientRect().bottom>edge+1)!;
    return {id:row.dataset.messageId,offset:row.getBoundingClientRect().top-edge};
  });
  await expect(page.locator('.message')).toHaveCount(120);
  const offset=()=>page.locator(`[data-message-id="${anchor.id}"]`).evaluate(row=>row.getBoundingClientRect().top-row.closest('.messages')!.getBoundingClientRect().top);
  await expect.poll(async()=>Math.abs(await offset()-anchor.offset)).toBeLessThan(2);
  // Simulate a late image above the anchor acquiring its natural height.
  await page.locator('.message').first().evaluate(row=>{row.style.minHeight='420px';});
  await expect.poll(async()=>Math.abs(await offset()-anchor.offset)).toBeLessThan(2);
  await page.evaluate(async()=>{const h=(window as any).__history;h.records.unshift({...h.records[0],id:'history-live',record:{...h.records[0].record,occurred_at:'2026-09-11T01:00:00Z'}});await h.store.getState().refresh(true);});
  await expect(page.locator('.message')).toHaveCount(121);
  await expect.poll(async()=>Math.abs(await offset()-anchor.offset)).toBeLessThan(2);
  await expect(page.getByRole('button',{name:'有新消息 · 回到最新'})).toBeVisible();
  await page.locator('.messages').evaluate(node=>{node.scrollTop=160;node.dispatchEvent(new Event('scroll'));});
  await expect(page.locator('.message')).toHaveCount(181);
  await expect(page.getByText('已到最早记录',{exact:true})).toHaveCount(1);
  await page.getByRole('button',{name:'有新消息 · 回到最新'}).click();
  await expect.poll(()=>page.locator('.messages').evaluate(node=>node.scrollHeight-node.scrollTop-node.clientHeight)).toBeLessThan(80);
});
