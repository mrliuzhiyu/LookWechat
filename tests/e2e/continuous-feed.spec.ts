import {test,expect} from '@playwright/test';

for(const mode of ['album','materials','saved'] as const){
  test(`${mode} loads on scroll, anchors live updates and reaches the end without page buttons`,async({page})=>{
    const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/');await expect(page.locator('.message').first()).toBeVisible();
    await page.evaluate(async(mode)=>{
      const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name ?? path;
      const {backend}=await import(url('/src/services/backend.ts'));const {useLibrary}=await import(url('/src/stores/library.ts'));
      const sample=useLibrary.getState().page.records.find((r:any)=>r.record.kind==='image');
      const make=(n:number)=>({...sample,id:`synthetic-feed-${n}`,saved:true,record:{...sample.record,source_id:`synthetic-feed-${n}`,kind:mode==='album'?'image':'file',title:`人工资料 ${n}`,text:'人工内容',occurred_at:new Date(Date.UTC(2026,8,14)+n*1000).toISOString(),details:{...sample.record.details,asset_key:`feed-asset-${n}`}}});
      const state={data:Array.from({length:180},(_,i)=>make(180-i)),calls:0,failNext:false,make,store:useLibrary};
      (window as any).__feedTest=state;
      backend.query=async(q:any)=>{
        state.calls++;await new Promise(r=>setTimeout(r,40));
        if(q.before_id && state.failNext){state.failNext=false;throw Error('人工暂时失败');}
        const filtered=q.before_id ? state.data.filter((r:any)=>Date.parse(r.record.occurred_at)<Date.parse(q.before_at) || (r.record.occurred_at===q.before_at && r.id>q.before_id)) : state.data;
        return {records:filtered.slice(q.offset,q.offset+q.limit),total:state.data.length};
      };
    },mode);
    await page.getByRole('button',{name:mode==='saved'?'收藏':'资料',exact:true}).click();
    if(mode==='album')await page.getByRole('button',{name:'图片相册',exact:true}).click();
    const root=page.locator(mode==='album'?'.album-library':'.record-list');
    const items=root.locator('[data-feed-key]');
    await expect(items).toHaveCount(60);
    await expect(page.getByRole('button',{name:/^(上一页|下一页)$/})).toHaveCount(0);
    await root.evaluate(el=>{el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll'));});
    await expect(items).toHaveCount(120);
    await root.evaluate(el=>{
      el.scrollTop=el.scrollHeight-el.clientHeight-900;el.dispatchEvent(new Event('scroll'));
      const edge=el.getBoundingClientRect().top;
      const anchor=[...el.querySelectorAll<HTMLElement>('[data-feed-key]')].find(row=>row.getBoundingClientRect().bottom>edge+1)!;
      (window as any).__feedAnchor={key:anchor.dataset.feedKey,offset:anchor.getBoundingClientRect().top-edge};
    });
    await page.evaluate(async()=>{
      const state=(window as any).__feedTest;state.data=[state.make(183),state.make(182),state.make(181),...state.data];
      state.data=state.data.map((r:any)=>r.id==='synthetic-feed-80'?{...r,record:{...r.record,title:'人工资源恢复完成'}}:r);
      await state.store.getState().refresh(true);
    });
    await expect(items).toHaveCount(123);
    await expect(page.getByRole('button',{name:'有新内容 · 回到最新'})).toBeVisible();
    await expect.poll(()=>root.evaluate(el=>{
      const saved=(window as any).__feedAnchor;
      const anchor=[...el.querySelectorAll<HTMLElement>('[data-feed-key]')].find(row=>row.dataset.feedKey===saved.key)!;
      return Math.abs(anchor.getBoundingClientRect().top-el.getBoundingClientRect().top-saved.offset);
    })).toBeLessThan(2);
    expect(await items.evaluateAll(nodes=>new Set(nodes.map(n=>(n as HTMLElement).dataset.feedKey)).size)).toBe(123);
    if(mode==='album')await expect(root.getByRole('button',{name:'查看图片：人工资源恢复完成',exact:true})).toHaveCount(1);
    else await expect(root.getByText('人工资源恢复完成',{exact:true})).toHaveCount(1);
    if(mode==='album'){
      // A viewer opened beyond the first 60 items retains the correct identity.
      await items.nth(90).evaluate(el=>(el as HTMLButtonElement).click());
      await expect(page.locator('.image-navigation')).toContainText('91 / 183');
      await page.getByRole('button',{name:'下一张图片'}).click();
      await expect(page.locator('.image-navigation')).toContainText('92 / 183');
      await page.keyboard.press('Escape');await expect(items).toHaveCount(123);
    }
    await page.getByRole('button',{name:'有新内容 · 回到最新'}).click();
    await expect.poll(()=>root.evaluate(el=>el.scrollTop)).toBeLessThan(2);
    await page.evaluate(()=>{(window as any).__feedTest.failNext=true;});
    await root.evaluate(el=>{el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll'));});
    await expect(page.getByRole('button',{name:'重试加载'})).toBeVisible();
    await expect(items).toHaveCount(123);
    await page.getByRole('button',{name:'重试加载'}).click();
    await expect(items).toHaveCount(183);
    await expect(root.getByText('已显示全部内容',{exact:true})).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}
