// Aggregate native acceptance only. No message text, identities or media paths.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
let browser;
for(let i=0;i<30;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:9229');break;}catch{await new Promise(r=>setTimeout(r,1000));}}
if(!browser)throw Error('Native endpoint unavailable');
let stage='initial';
try{
  const page=browser.contexts().flatMap(c=>c.pages())[0];
  let errors=0;const errorKinds=[];
  page.on('pageerror',()=>{errors++;errorKinds.push('pageerror');});
  page.on('console',e=>{if(e.type()==='error'){errors++;errorKinds.push(...(e.text().match(/ERR_[A-Z_]+|status of \d+/g)??['console-error']));}});
  await page.goto('http://127.0.0.1:1421/');await page.locator('.conversation-row').first().waitFor({timeout:90000});
  if(!await page.evaluate(()=>!!window.__TAURI_INTERNALS__))throw Error('Native required');
  await page.getByRole('navigation',{name:'会话分类'}).getByRole('button',{name:/群聊/}).click();
  stage='select-group';
  await page.evaluate(async()=>{
    const path=performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname==='/src/stores/library.ts')?.name ?? '/src/stores/library.ts';
    const {useLibrary}=await import(path);window.__historyStore=useLibrary;
  });
  await page.waitForFunction(()=>!window.__historyStore.getState().loading && window.__historyStore.getState().conversations.some(c=>c.count>=300));
  const index=await page.evaluate(()=>window.__historyStore.getState().conversations.findIndex(c=>c.count>=300));
  await page.locator('.conversation-row').nth(index).click();
  await page.waitForFunction(()=>!window.__historyStore.getState().loading && document.querySelectorAll('.message').length>=60);
  const rounds=[];
  for(let i=0;i<3;i++){
    stage=`history-${i+1}`;
    const start=Date.now();
    const before=await page.locator('.messages').evaluate(node=>{
      node.scrollTop=170;node.dispatchEvent(new Event('scroll'));
      const messages=[...node.querySelectorAll('[data-message-id]')],edge=node.getBoundingClientRect().top;
      const anchor=messages.find(row=>row.getBoundingClientRect().bottom>edge+1);
      window.__historyAnchor={id:anchor.dataset.messageId,offset:anchor.getBoundingClientRect().top-edge};
      return messages.length;
    });
    await page.waitForFunction(count=>document.querySelectorAll('.message').length>=count+60 && !window.__historyStore.getState().loadingOlder,before,{timeout:30000});
    const state=await page.locator('.messages').evaluate(node=>{
      const messages=[...node.querySelectorAll('[data-message-id]')];
      const anchor=messages.find(row=>row.dataset.messageId===window.__historyAnchor.id);
      return {loaded:messages.length,unique:new Set(messages.map(row=>row.dataset.messageId)).size,drift:Math.abs(anchor.getBoundingClientRect().top-node.getBoundingClientRect().top-window.__historyAnchor.offset)};
    });
    rounds.push({...state,loadMs:Date.now()-start});
    if(state.drift>2 || state.unique!==state.loaded){console.log(JSON.stringify({roundFailed:state}));throw Error('History moved or duplicated');}
  }
  const buttons=await page.getByRole('button',{name:/^(更早消息|较新消息)$/}).count();
  const report={native:true,rounds,buttons,errors,errorKinds};
  await fs.writeFile('artifacts/ui/native-history-scroll.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  if(buttons || errors)throw Error('Native history acceptance failed');
}catch{console.log(JSON.stringify({verification:'failed',stage}));process.exitCode=1;}
finally{await browser.close();}
