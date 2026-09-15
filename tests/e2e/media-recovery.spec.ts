import {test,expect,type Page} from '@playwright/test';

async function setup(page:Page,kind:'image'|'video') {
  await page.goto('/');await page.locator('.message').first().waitFor();
  await page.evaluate(async(kind)=>{
    const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name||path;
    const {backend}=await import(url('/src/services/backend.ts'));
    (window as any).imageReads=[];
    backend.prepareAsset=async(_id:string,_child:number[],refresh:boolean)=>{
      (window as any).imageReads.push(refresh);
      if((window as any).imageReads.length===1)throw new Error('请登录此内容对应的电脑微信账号');
      return {path:'authored',preview_path:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="gray"/></svg>'),name:'人工图片',size:100,mime:'image/svg+xml'};
    };
    backend.prepareMedia=async()=>({path:'/fixtures/playback/synthetic.mp4',name:'人工视频',mime:'video/mp4',size:100});
    backend.cancelMedia=async()=>{};
    backend.openOriginal=async()=>{throw new Error('本机原件已移动');};
    const {useLibrary}=await import(url('/src/stores/library.ts'));const current=useLibrary.getState().page;const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,kind,title:'人工恢复检查',text:'',details:{attachments:[{locator:'msg/authored',name:'人工附件',size:100,variant:'original'}],visuals:kind==='image'?[{key:'authored',status:'ready',preview_path:'/fixtures/does-not-exist.png',thumb_path:'/fixtures/does-not-exist.png'}]:[]}}}]}});
  },kind);
  await page.locator('.message').click();
}
test('broken image cache can retry original and retains the actual failure reason',async({page})=>{
  await setup(page,'image');const dialog=page.getByRole('dialog',{name:'图片查看器'});
  await expect(dialog).toContainText('缓存可能已失效');
  await dialog.getByRole('button',{name:'重新读取图片'}).click();
  await expect(dialog).toContainText('请登录此内容对应的电脑微信账号');
  await dialog.getByRole('button',{name:'重新读取图片'}).click();
  await expect.poll(()=>dialog.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(32);
  expect(await page.evaluate(()=>(window as any).imageReads)).toEqual([true,true]);
});
test('an error replacing a playing video releases the removed media element',async({page})=>{
  await setup(page,'video');const dialog=page.getByRole('dialog',{name:'视频播放器'});const video=dialog.locator('video');
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(async(v:HTMLVideoElement)=>{v.loop=true;v.muted=true;(window as any).removedVideo=v;await v.play();});
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.paused)).toBe(false);
  await dialog.getByRole('button',{name:'打开本地原件'}).click();
  await expect(dialog).toContainText('本机原件已移动');await expect(video).toHaveCount(0);
  expect(await page.evaluate(()=>({paused:(window as any).removedVideo.paused,src:(window as any).removedVideo.getAttribute('src')}))).toEqual({paused:true,src:null});
});
