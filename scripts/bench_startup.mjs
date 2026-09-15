// Timings and counts only. Requires temporary localhost WebView2 debugging.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9229');
try {
  const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url()==='http://127.0.0.1:1421/');
  if(!page || !await page.evaluate(()=>!!window.__TAURI_INTERNALS__))throw new Error('Native app required');
  const runs=[];
  for(let i=0;i<3;i++){
    const start=performance.now();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelectorAll('.message').length>0 && document.querySelectorAll('.conversation-row').length>0,null,{timeout:90000});
    runs.push({readyMs:Math.round(performance.now()-start),people:await page.locator('.conversation-row').count(),messages:await page.locator('.message').count()});
  }
  console.log(JSON.stringify(runs));
  await fs.writeFile(`artifacts/ui/startup-${process.argv[2]??'measurement'}.json`,JSON.stringify(runs,null,2));
}finally{await browser.close();}
