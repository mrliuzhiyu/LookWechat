import {test,expect as baseExpect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
const config=JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json',import.meta.url),'utf8'));
test.setTimeout(90000);
const expect=baseExpect.configure({timeout:30000});

// Entirely authored PDF, including its cross-reference offsets.
function syntheticPdf() {
  const content='BT /F1 24 Tf 50 740 Td (Authored document test) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let pdf='%PDF-1.4\n';const offsets=[0];
  objects.forEach((value,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${value}\nendobj\n`;});
  const xref=pdf.length;pdf+=`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Root 1 0 R /Size 7 >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf).toString('base64');
}
async function setup(page:Page,extension='pdf',available=true,failure=false,csp=false) {
  await page.goto('/',{waitUntil:'domcontentloaded'});await page.locator('.message').first().waitFor();
  await page.evaluate(async({extension,available,failure,data})=>{
    const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name||path;
    const {backend}=await import(url('/src/services/backend.ts'));let calls=0;
    backend.readDocument=async()=>{calls++;if(failure && calls===1)throw new Error('本机原件已移动或无法读取');return {data,extension};};
    backend.openOriginal=async()=>{throw new Error('系统未能打开原件');};
    backend.revealOriginal=async()=>{(window as any).revealed=true;};
    const {useLibrary}=await import(url('/src/stores/library.ts'));const current=useLibrary.getState().page;const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,kind:'file',title:`人工文档.${extension}`,text:'人工文档',details:{attachments:available?[{locator:`msg/authored.${extension}`,name:`人工文档.${extension}`,size:1024,variant:'original'}]:[]}}}]}});
  },{extension,available,failure,data:syntheticPdf()});
  if(csp)await page.evaluate(policy=>{const meta=document.createElement('meta');meta.httpEquiv='Content-Security-Policy';meta.content=policy;document.head.append(meta);},config.app.security.csp);
  await page.locator('.message').click();
}
test('PDF renders actual pages locally under desktop CSP with continuous scrolling',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.name));
  await setup(page,'pdf',true,false,true);
  await expect(page.getByLabel('文档预览')).toContainText('共 2 页');
  await expect(page.getByRole('button',{name:'打开本地附件',exact:true})).toBeInViewport();
  const first=page.getByLabel('第 1 页文档内容');
  await expect.poll(()=>first.evaluate((canvas:HTMLCanvasElement)=>{
    if(!canvas.width)return 0;const bytes=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
    let dark=0;for(let i=0;i<bytes.length;i+=4)if(bytes[i]<80 && bytes[i+3]>0)dark++;return dark;
  })).toBeGreaterThan(50);
  await page.screenshot({path:'artifacts/document-preview.png'});
  await page.getByLabel('PDF 第 2 页').scrollIntoViewIfNeeded();
  await expect.poll(()=>page.getByLabel('第 2 页文档内容').evaluate((c:HTMLCanvasElement)=>c.height)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
test('missing file is explained and a read failure can be retried',async({page})=>{
  await setup(page,'pdf',false);await expect(page.locator('article')).toContainText('请先在电脑微信中打开或下载');
  await expect(page.getByRole('button',{name:'打开本地附件'})).toHaveCount(0);
  await page.getByText('原件缺失怎么办',{exact:true}).click();await expect(page.locator('.source-help')).toContainText('等待后台自动扫描');
  await setup(page,'pdf',true,true);await expect(page.getByLabel('文档预览')).toContainText('本机原件已移动');
  await page.getByRole('button',{name:'重试预览'}).click();await expect(page.getByLabel('文档预览')).toContainText('共 2 页');
});

test('PDF text is selectable and search jumps across continuous pages',async({page})=>{
  await setup(page,'pdf',true,false,true);
  const text=page.locator('[data-pdf-page="1"] .pdf-text-layer span').first();
  await expect(text).toHaveText('Authored document test');
  await expect.poll(()=>text.evaluate(element=>{const r=element.getBoundingClientRect();return r.width>100 && r.height>10;})).toBe(true);
  const box=await text.boundingBox();
  await page.mouse.move(box!.x+1,box!.y+box!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width-1,box!.y+box!.height/2,{steps:12});await page.mouse.up();
  await expect.poll(()=>page.evaluate(()=>window.getSelection()?.toString())).toContain('document');
  await page.getByRole('searchbox',{name:'文内搜索'}).fill('DOCUMENT');
  await expect(page.locator('.pdf-toolbar')).toContainText('1 / 2 处');
  await expect(page.locator('[data-pdf-page="1"] mark.selected')).toHaveText('document');
  await page.getByRole('button',{name:'下一个结果'}).click();
  await expect(page.locator('.pdf-toolbar')).toContainText('2 / 2 处');
  await expect(page.locator('[data-pdf-page="2"] mark.selected')).toBeInViewport();
  await page.setViewportSize({width:900,height:750});
  await expect(page.locator('[data-pdf-page="2"] mark.selected')).toHaveText('document');
  await page.screenshot({path:'artifacts/pdf-search-selection.png'});
  await page.setViewportSize({width:1440,height:960});
  await page.locator('.pdf-reader').evaluate(node=>{let parent=node.parentElement;while(parent && !['auto','scroll'].includes(getComputedStyle(parent).overflowY))parent=parent.parentElement;if(!parent)throw new Error('Missing reader scroll container');parent.scrollTop=0;(window as any).pdfScrollContainer=parent;});
  await expect.poll(()=>page.getByLabel('第 2 页文档内容').evaluate((node:HTMLCanvasElement)=>node.width)).toBe(0);
  await page.setViewportSize({width:900,height:750});
  await page.locator('[data-pdf-page="2"]').evaluate(node=>{const pane=(window as any).pdfScrollContainer;pane.scrollTop+=node.getBoundingClientRect().top-pane.getBoundingClientRect().top-100;(window as any).manualPdfScroll=pane.scrollTop;});
  await expect(page.locator('[data-pdf-page="2"] mark.selected')).toHaveText('document');
  await expect.poll(()=>page.evaluate(()=>Math.abs((window as any).pdfScrollContainer.scrollTop-(window as any).manualPdfScroll))).toBeLessThan(2);
  await page.getByRole('searchbox',{name:'文内搜索'}).fill('nonexistent');
  await expect(page.locator('.pdf-toolbar')).toContainText('未找到匹配文字');
  await expect(page.locator('.pdf-text-layer mark')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'下一个结果'})).toBeDisabled();
});
test('Office documents offer system opening and folder fallback',async({page})=>{
  await setup(page,'doc');await expect(page.locator('article')).toContainText('暂不支持应用内预览');
  await page.getByRole('button',{name:'打开本地附件'}).click();await expect(page.getByRole('alert')).toContainText('系统未能打开原件');
  await page.getByRole('button',{name:'在文件夹中显示'}).click();await expect.poll(()=>page.evaluate(()=>(window as any).revealed)).toBe(true);
});

test('a slow document read shows elapsed time and remains retryable',async({page})=>{
  await setup(page,'doc');await page.clock.install();
  await page.evaluate(async()=>{
    const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name||path;
    const {backend}=await import(url('/src/services/backend.ts'));
    backend.readDocument=()=>new Promise((_resolve,reject)=>{(window as any).rejectSlowRead=reject;});
    const {useLibrary}=await import(url('/src/stores/library.ts'));const current=useLibrary.getState().page;const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,title:'等待测试.pdf',details:{attachments:[{name:'等待测试.pdf',locator:'msg/authored.pdf',size:1024,variant:'original'}]}}}]}});
  });
  await expect(page.getByLabel('文档预览')).toContainText('正在读取本地文档');
  await page.clock.fastForward(6000);
  await expect(page.getByLabel('文档预览')).toContainText('已等待 6 秒');
  await page.evaluate(()=>(window as any).rejectSlowRead(new Error('本机未找到原件')));
  await expect(page.getByLabel('文档预览')).toContainText('本机未找到原件');
  await expect(page.getByRole('button',{name:'重试预览'})).toBeVisible();
  await expect(page.getByLabel('文档预览')).not.toContainText('已等待');
});
test('forwarded PDF reads its child identity and closes back to the parent',async({page})=>{
  await setup(page,'docx');
  await page.evaluate(async(data)=>{
    const url=(path:string)=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name||path;
    const {backend}=await import(url('/src/services/backend.ts'));
    backend.readDocument=async(_id:string,path:number[])=>{(window as any).documentChildPath=path;return {data,extension:'pdf'};};
    const {useLibrary}=await import(url('/src/stores/library.ts'));const current=useLibrary.getState().page;const first=current.records[0];
    useLibrary.setState({page:{...current,records:[{...first,record:{...first.record,kind:'other',title:'人工转发',details:{rich:{type:'forward',items:[{kind:'file',title:'子文件.pdf',attachments:[{locator:'msg/child.pdf',name:'子文件.pdf',size:1024,variant:'original'}]}]}}}}]}});
  },syntheticPdf());
  await page.getByRole('button',{name:'查看文件',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'文档阅读器'});await expect(dialog).toContainText('共 2 页');
  expect(await page.evaluate(()=>(window as any).documentChildPath)).toEqual([0]);
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(page.locator('article')).toContainText('人工转发');
});
