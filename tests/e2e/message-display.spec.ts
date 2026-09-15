import {test,expect} from '@playwright/test';
test('message emoji are local images and unknown tokens stay readable',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.name));
  await page.goto('/');await page.locator('.message').first().waitFor();
  await page.evaluate(async()=>{
    const url=performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname==='/src/stores/library.ts')?.name ?? '/src/stores/library.ts';
    const {useLibrary}=await import(url);
    const current=useLibrary.getState().page;
    const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,kind:'text',text:'人工消息[LetMeSee][微笑][unknown-code]<script>test</script>',details:{...first.record.details,message_type:undefined}}}]}});
  });
  const bubble=page.locator('.message-body');
  await expect(bubble.locator('img')).toHaveAttribute('src','/emoji/LetMeSee.png');
  await expect.poll(()=>bubble.locator('img').evaluate((img:HTMLImageElement)=>img.complete && img.naturalWidth>0)).toBe(true);
  await expect(bubble.locator('.wechat-emoji-sprite')).toHaveCSS('background-position','-49.5px -49.5px');
  await expect(bubble).toContainText('[unknown-code]<script>test</script>');
  expect(errors).toEqual([]);
});
