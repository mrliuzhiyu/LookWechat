import {test,expect} from '@playwright/test';

async function setup(page:import('@playwright/test').Page,kind:'video'|'audio',failure=false) {
  await page.goto('/');await page.locator('.message').first().waitFor();
  await page.evaluate(async({kind,failure})=>{
    const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name||path;
    const {backend}=await import(url('/src/services/backend.ts'));
    let calls=0;
    backend.prepareMedia=async()=>{calls++;if(failure && calls===1)throw new Error('本机未找到原件');return {path:`/fixtures/playback/synthetic.${kind==='video'?'mp4':'wav'}`,mime:kind==='video'?'video/mp4':'audio/wav',duration:3,size:100,name:'人工媒体',has_audio:kind==='audio'};};
    backend.cancelMedia=async()=>{};
    const {useLibrary}=await import(url('/src/stores/library.ts'));
    const current=useLibrary.getState().page;const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,kind,title:'人工媒体',text:'人工媒体',details:{...first.record.details,duration:3,rich:undefined,message_type:undefined}}}]}});
  },{kind,failure});
}
test('video opens directly, plays to end, seeks and returns to the same message',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.name));
  await setup(page,'video');const row=page.locator('.message');const top=await row.evaluate(e=>e.getBoundingClientRect().top);
  await row.click();const dialog=page.getByRole('dialog',{name:'视频播放器'});await expect(dialog).toBeVisible();
  const video=dialog.locator('video');await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate((v:HTMLVideoElement)=>{v.muted=true;return v.play();});
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.ended),{timeout:10000}).toBe(true);
  await video.evaluate((v:HTMLVideoElement)=>{v.currentTime=1;});
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(1,0);
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
  expect(Math.abs((await row.evaluate(e=>e.getBoundingClientRect().top))-top)).toBeLessThan(1);
  await expect(page.locator('article')).toHaveCount(0);expect(errors).toEqual([]);
});
test('voice recovery failure is retryable and decoded audio plays',async({page})=>{
  await setup(page,'audio',true);await page.locator('.message').click();
  const dialog=page.getByRole('dialog',{name:'语音播放器'});
  await expect(dialog).toContainText('本机未找到原件');await dialog.getByRole('button',{name:'重试',exact:true}).click();
  const audio=dialog.locator('audio');await expect.poll(()=>audio.evaluate((a:HTMLAudioElement)=>a.readyState)).toBeGreaterThanOrEqual(2);
  await audio.evaluate((a:HTMLAudioElement)=>{a.muted=true;return a.play();});
  await expect.poll(()=>audio.evaluate((a:HTMLAudioElement)=>a.currentTime)).toBeGreaterThan(.1);
  await dialog.getByRole('button',{name:'关闭播放器'}).click();await expect(page.locator('audio')).toHaveCount(0);
});
test('quotes and forwarded messages render inert text and nested attachments',async({page})=>{
  await setup(page,'video');
  await page.evaluate(async()=>{
    const url=performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname==='/src/stores/library.ts')?.name||'/src/stores/library.ts';
    const {useLibrary}=await import(url);const current=useLibrary.getState().page;const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,kind:'other',title:'人工合并聊天',details:{rich:{type:'forward',items:[{kind:'text',sender:'甲',text:'<script>test</script>[微笑]'},{kind:'video',sender:'乙',title:'人工视频',attachments:[{locator:'msg/synthetic.mp4',name:'synthetic.mp4',size:100,variant:'original'}]}]}}}}]}});
  });
  await page.locator('.message').click();await expect(page.locator('article')).toContainText('<script>test</script>');
  await page.getByRole('button',{name:'查看视频',exact:true}).click();await expect(page.getByRole('dialog',{name:'视频播放器'})).toBeVisible();
});
