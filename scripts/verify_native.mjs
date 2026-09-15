// Development-only WebView2 check. The port belongs to the explicitly launched LookWechat process.
// Output is aggregate verification only; never print message text or media paths.
import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9229');
try {
  const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url()==='http://127.0.0.1:1421/');
  if(!page || !await page.evaluate(()=>!!window.__TAURI_INTERNALS__))throw new Error('Expected LookWechat native page');
  const errors=[];page.on('pageerror',()=>errors.push('pageerror'));
  page.on('console',event=>{if(event.type()==='error')errors.push('console-error');});
  await page.reload();
  await page.locator('.record-row').first().waitFor({timeout:90000});
  await page.getByRole('button',{name:'资料',exact:true}).click();
  await page.getByLabel('内容类型').selectOption('image');
  await page.locator('.image-thumb img').first().waitFor({timeout:60000});
  await page.locator('.album-item').filter({has:page.locator('.image-thumb img'),hasNot:page.locator('.image-thumb small')}).first().click();
  await page.waitForFunction(()=>document.querySelector('dialog img')?.naturalWidth>0,null,{timeout:60000});
  const picture=await page.locator('dialog img').evaluate(e=>({width:e.naturalWidth,height:e.naturalHeight}));
  await page.getByRole('button',{name:'实际尺寸',exact:true}).click();
  if(!await page.locator('.lightbox.actual-size').count())throw new Error('Image zoom failed');
  await page.keyboard.press('Escape');
  if(await page.locator('dialog').count())throw new Error('Image close failed');
  await page.getByRole('button',{name:'聊天',exact:true}).click();
  await page.getByRole('navigation',{name:'会话分类'}).getByRole('button',{name:/群聊/}).click();
  await page.waitForFunction(()=>{const rows=document.querySelectorAll('.conversation-row');return rows.length>0 && document.querySelector('.chat-categories [aria-pressed=true]')?.textContent.startsWith('群聊') && !document.querySelector('.library[aria-busy=true]');},{},{timeout:90000});
  const groups=await page.locator('.record-row').count();
  const avatars=await page.locator('.avatar img').evaluateAll(es=>es.filter(e=>e.naturalWidth>0).length);
  if(!avatars)throw new Error('No native avatar loaded');
  await page.getByRole('navigation',{name:'会话分类'}).getByRole('button',{name:/个人/}).click();
  await page.waitForFunction(()=>{const rows=document.querySelectorAll('.conversation-row');return rows.length>0 && document.querySelector('.chat-categories [aria-pressed=true]')?.textContent.startsWith('个人') && !document.querySelector('.library[aria-busy=true]');},{},{timeout:90000});
  const chatPicture=page.locator('.message').filter({has:page.locator('.image-thumb img')}).first();
  await chatPicture.click({timeout:30000});
  await page.waitForFunction(()=>document.querySelector('dialog img')?.naturalWidth>0,null,{timeout:60000});
  if(await page.locator('.reader article').count())throw new Error('Image opened an intermediate details page');
  await page.keyboard.press('Escape');
  if(!await page.locator('.chat-reader').count())throw new Error('Image close lost the chat');
  let largeImages=[];
  try {
    const paths=JSON.parse(await fs.readFile('artifacts/live-read/native-large-images.json','utf8'));
    for(const path of paths)largeImages.push(await page.evaluate(url=>new Promise((resolve,reject)=>{
      const image=new Image();image.onload=()=>resolve({width:image.naturalWidth,height:image.naturalHeight});
      image.onerror=()=>reject(new Error('Large local image could not load'));image.src=url;
    }),'http://asset.localhost/'+encodeURIComponent(path)));
  } catch(error) {if(error.code!=='ENOENT')throw error;}
  const report={native:true,picture,directChatImage:true,groups,avatarsLoaded:avatars,privateFilter:true,largeImages,errors:errors.length};
  await fs.writeFile('artifacts/ui/native-verification.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
  if(errors.length)throw new Error('Native UI reported errors');
} finally {await browser.close();}
