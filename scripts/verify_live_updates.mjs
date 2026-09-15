// Reports aggregate timings only. Never print chat text, IDs, file paths or keys.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
let browser;
for(let attempt=0;attempt<30;attempt++){
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:9229');break;}
  catch{await new Promise(r=>setTimeout(r,1000));}
}
if(!browser)throw Error('Native debug endpoint unavailable');
try{
  const page=browser.contexts().flatMap(c=>c.pages())[0];
  let errors=0;
  const errorKinds=[];
  page.on('pageerror',()=>{errors++;errorKinds.push('pageerror');});
  page.on('console',event=>{if(event.type()==='error'){errors++;errorKinds.push(...(event.text().match(/ERR_[A-Z_]+|status of \d+/g)??['console-error']));}});
  await page.waitForURL('http://127.0.0.1:1421/',{timeout:90000});
  if(!await page.evaluate(()=>!!window.__TAURI_INTERNALS__))throw Error('Native required');
  await page.reload();await page.locator('.conversation-row').first().waitFor({timeout:90000});
  await page.getByRole('navigation',{name:'会话分类'}).getByRole('button',{name:/群聊/}).click();
  await page.locator('.conversation-row').first().click();
  await page.evaluate(async()=>{
    const moduleUrl=path=>performance.getEntriesByType('resource').findLast(e=>new URL(e.name).pathname===path)?.name ?? path;
    const [{listen},{useLibrary},{backend}]=await Promise.all([import('/node_modules/@tauri-apps/api/event.js'),import(moduleUrl('/src/stores/library.ts')),import(moduleUrl('/src/services/backend.ts'))]);
    const probe={ready:false,events:0,visibleChanges:0,samples:[],waiting:[],cycleMs:0,errors:0};
    window.__liveProbe=probe;
    const unlisten=await listen('library-updated',event=>{
      const data=event.payload;
      if(probe.ready && data.live && data.inserted>0){probe.events++;probe.waiting.push({total:useLibrary.getState().stats.total,observed:data.observed_at_ms});}
    });
    const unsubscribe=useLibrary.subscribe((state,previous)=>{
      if(!probe.ready || state.page===previous.page || state.loading)return;
      if(state.page.records[0]?.id!==previous.page.records[0]?.id)probe.visibleChanges++;
      const finished=probe.waiting.filter(item=>state.stats.total>item.total);
      for(const item of finished)if(item.observed)probe.samples.push(Date.now()-item.observed);
      probe.waiting=probe.waiting.filter(item=>!finished.includes(item));
    });
    window.__liveProbeStop=()=>{unlisten();unsubscribe();};
    window.__liveProbeStatus=async()=>{const state=await backend.autoSync();probe.cycleMs=state.live_cycle_ms ?? 0;return {state:state.live_state,inserted:state.live_inserted,cycleMs:probe.cycleMs};};
  });
  const start=Date.now();let status;
  while(Date.now()-start<180000){status=await page.evaluate(()=>window.__liveProbeStatus());if(status.state==='watching')break;await new Promise(r=>setTimeout(r,2000));}
  if(status.state!=='watching')throw Error('Live reader did not become ready');
  console.log(JSON.stringify({phase:'watching',warmupMs:Date.now()-start,cycleMs:status.cycleMs}));
  await page.evaluate(()=>{window.__liveProbe.ready=true;});
  const cycles=[];
  for(let i=0;i<20;i++){
    await new Promise(r=>setTimeout(r,2000));
    const sample=await page.evaluate(()=>window.__liveProbeStatus());
    if(sample.state==='watching')cycles.push(sample.cycleMs);
  }
  status=await page.evaluate(()=>window.__liveProbeStatus());
  const report=await page.evaluate(()=>{
    const p=window.__liveProbe;const values=p.samples.sort((a,b)=>a-b);window.__liveProbeStop();
    return {events:p.events,visibleChanges:p.visibleChanges,renderSamples:values.length,detectToRenderMs:values.length ? {min:values[0],median:values[Math.floor(values.length/2)],max:values.at(-1)} : null,cycleMs:p.cycleMs};
  });
  report.liveState=status.state;
  report.errors=errors;
  report.errorKinds=errorKinds;
  report.observedCyclesMs=cycles;
  await fs.writeFile('artifacts/ui/native-live-updates.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  if(status.state!=='watching' || !report.events || !report.renderSamples || errors)throw Error('No verified error-free live updates during observation');
}catch(error){console.log(JSON.stringify({verification:'failed',reason:error.message?.startsWith('No verified') ? error.message : 'Native live verification did not complete'}));process.exitCode=1;}
finally{await browser.close();}
