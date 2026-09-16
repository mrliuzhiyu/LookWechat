import {lazy,Suspense,useEffect,useState} from 'react';
import {AiPage} from './components/AiPage';
import {backend,desktop} from './services/backend';
import {errorMessage} from './stores/library';
import './ai.css';

const ModelSettings=lazy(()=>import('./components/ModelSettings').then(m=>({default:m.ModelSettings})));

/** Standalone assistant surface. No dependency on App or library navigation. */
export default function AssistantApp(){
  const [settings,setSettings]=useState(false);
  const [status,setStatus]=useState(desktop?'正在连接本机资料':'网页预览 · 不读取真实微信');
  useEffect(()=>{
    if(!desktop)return;
    let disposed=false;let timer:ReturnType<typeof setTimeout>;
    async function tick(){
      try{const sync=await backend.autoSync();if(!disposed)setStatus(sync.message);}
      catch(e){if(!disposed)setStatus(errorMessage(e));}
      if(!disposed)timer=setTimeout(()=>void tick(),8000);
    }
    void tick();return()=>{disposed=true;clearTimeout(timer);};
  },[]);
  return <main className="assistant-app">
    <AiPage active={!settings} onSettings={()=>setSettings(true)}/>
    <div className="assistant-status" role="status">{status}</div>
    {settings && <Suspense fallback={<p role="status">正在打开设置…</p>}><ModelSettings onClose={()=>setSettings(false)}/></Suspense>}
  </main>;
}
