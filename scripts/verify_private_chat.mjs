// Read-only native acceptance. Never emit contact names, text or media paths.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9229');
try {
  const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url()==='http://127.0.0.1:1421/');
  if(!page || !await page.evaluate(()=>!!window.__TAURI_INTERNALS__))throw new Error('Native LookWechat required');
  let errors=0;page.on('pageerror',()=>errors++);page.on('console',m=>{if(m.type()==='error')errors++;});
  await page.reload();
  await page.locator('.conversation-row').first().waitFor({timeout:90000});
  const navigation=page.getByRole('navigation',{name:'会话分类'});
  if(await navigation.getByRole('button',{name:/个人/}).getAttribute('aria-pressed')!=='true')throw new Error('People are hidden by default');
  await page.waitForFunction(()=>!document.querySelector('.library[aria-busy=true]') && document.querySelectorAll('.message').length>0,{},{timeout:90000});
  const people=await page.locator('.conversation-row').count();
  const messages=await page.locator('.message').count();
  const avatars=await page.locator('.avatar img').evaluateAll(es=>es.filter(e=>e.naturalWidth>0).length);
  const outgoing=await page.locator('.message.outgoing').count();
  const incoming=await page.locator('.message.incoming').count();
  if(!avatars || !messages)throw new Error('Personal messages or avatars did not render');
  await page.screenshot({path:'artifacts/ui/native-private-redacted.png',maskColor:'#dedede',mask:[page.locator('.conversation-title strong'),page.locator('.conversation-preview'),page.locator('.message-body'),page.locator('.message-sender'),page.locator('.chat-heading strong'),page.locator('.avatar'),page.locator('.message .image-thumb')]});
  await navigation.getByRole('button',{name:/公众号/}).click();
  await page.waitForFunction(()=>!document.querySelector('.library[aria-busy=true]') && document.querySelectorAll('.conversation-row').length>0,{},{timeout:90000});
  const official=await page.locator('.conversation-row').count();
  await navigation.getByRole('button',{name:/个人/}).click();
  await page.waitForFunction(()=>!document.querySelector('.library[aria-busy=true]') && document.querySelectorAll('.message').length>0,{},{timeout:90000});
  if(await page.locator('.conversation-row').count()!==people)throw new Error('Personal filter did not restore');
  const report={native:true,people,messages,avatarsLoaded:avatars,incoming,outgoing,official,errors};
  await fs.writeFile('artifacts/ui/native-private-verification.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));if(errors)throw new Error('Native UI errors');
}finally{await browser.close();}
