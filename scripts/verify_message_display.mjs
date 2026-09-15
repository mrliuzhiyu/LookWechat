// Aggregate acceptance against the local desktop only; never print message content or IDs.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9229');
try {
  const page=browser.contexts().flatMap(c=>c.pages())[0];
  let errors=0;page.on('pageerror',()=>errors++);
  await page.goto('http://127.0.0.1:1421/');
  await page.locator('.conversation-row').first().waitFor({timeout:90000});
  await page.evaluate(async()=>{
    const url=path=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name ?? path;
    const {backend}=await import(url('/src/services/backend.ts'));
    const {useLibrary}=await import(url('/src/stores/library.ts'));
    window.__display={backend,store:useLibrary};
    const query={text:'[LetMeSee]',kind:'',source:'wechat',saved_only:false,offset:0,limit:1,view:'chats',category:'group'};
    const found=await backend.query(query);const row=found.records[0];
    if(!row)throw Error('Required source emoji sample unavailable');
    useLibrary.setState({search:'[LetMeSee]',category:'group',conversation:{account_id:row.account_id,conversation_id:row.record.conversation_id,name:row.record.conversation_name,category:'group',count:1,last_at:row.record.occurred_at,preview:''},page:{records:[],total:0},loading:true,revision:useLibrary.getState().revision+1});
    await useLibrary.getState().refresh();
  });
  await page.locator('.message-body img.wechat-emoji').first().waitFor({timeout:30000});
  await page.waitForFunction(()=>[...document.querySelectorAll('.message-body img.wechat-emoji')].every(i=>i.complete && i.naturalWidth>0));
  const report=await page.evaluate(()=>{
    const rows=window.__display.store.getState().page.records;
    return {native:!!window.__TAURI_INTERNALS__,emojiImages:document.querySelectorAll('.message-body img.wechat-emoji').length,
      prefixLeaks:rows.filter(r=>{const d=r.record.details,s=d?.sender_id || d?.raw?._sender;return s && r.record.text.startsWith(s+':\n');}).length,
      avatarsLoaded:[...document.querySelectorAll('.message .avatar img')].filter(i=>i.complete && i.naturalWidth>0).length};
  });
  report.errors=errors;
  await fs.writeFile('artifacts/ui/native-message-display.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
  if(!report.native || !report.emojiImages || report.prefixLeaks || errors)throw Error('Display acceptance failed');
  await page.evaluate(async()=>{window.__display.store.getState().setSearch('');await window.__display.store.getState().refresh();});
} catch {console.log(JSON.stringify({verification:'failed'}));process.exitCode=1;}
finally {await browser.close();}
