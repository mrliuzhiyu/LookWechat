import {test,expect} from '@playwright/test';

test('latest messages follow at bottom and do not interrupt reading history',async({page})=>{
  await page.goto('/');await expect(page.locator('.message')).toHaveCount(2);
  await page.evaluate(async()=>{
    const path=performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname==='/src/stores/library.ts')?.name ?? '/src/stores/library.ts';const {useLibrary}=await import(path);
    const sample=useLibrary.getState().page.records.find((r:{record:{kind:string}})=>r.record.kind==='text');
    const rows=Array.from({length:40},(_,i)=>({...sample,id:`live-demo-${39-i}`,record:{...sample.record,text:`人工消息 ${39-i}`,occurred_at:new Date(Date.UTC(2026,8,11,0,39-i)).toISOString()}}));
    useLibrary.setState({page:{records:rows,total:40},loading:false});
  });
  await expect(page.locator('.message')).toHaveCount(40);
  await expect.poll(()=>page.locator('.messages').evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight)).toBeLessThan(80);
  await page.locator('.messages').evaluate(e=>{e.scrollTop=0;e.dispatchEvent(new Event('scroll'));});
  await page.evaluate(async()=>{
    const path=performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname==='/src/stores/library.ts')?.name ?? '/src/stores/library.ts';const {useLibrary}=await import(path);const previous=useLibrary.getState().page;
    // Same-second records may sort before the final bubble; still count as new.
    useLibrary.setState({page:{records:[previous.records[0],{...previous.records[0],id:'live-demo-new',record:{...previous.records[0].record,text:'人工新增消息'}},...previous.records.slice(1)],total:41}});
  });
  await expect(page.getByRole('button',{name:'有新消息 · 回到最新'})).toBeVisible();
  expect(await page.locator('.messages').evaluate(e=>e.scrollTop)).toBe(0);
  await page.getByRole('button',{name:'有新消息 · 回到最新'}).click();
  await expect.poll(()=>page.locator('.messages').evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight)).toBeLessThan(80);
});
