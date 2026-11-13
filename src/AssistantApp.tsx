import {lazy,Suspense,useEffect,useState} from 'react';
import {useAccounts} from './hooks/useAccounts';
import {AccountMenu} from './components/AccountMenu';
import {AiPage} from './components/AiPage';
import {backend,desktop} from './services/backend';
import {errorMessage} from './stores/library';
import './ai.css';

const ModelSettings=lazy(()=>import('./components/ModelSettings').then(m=>({default:m.ModelSettings})));

/** Standalone assistant surface. No dependency on App or library navigation. */
export default function AssistantApp(){
  const account=useAccounts();
  useEffect(()=>{void account.refresh();},[account.refresh]);
  const [settings,setSettings]=useState(false);
  const [status,setStatus]=useState(desktop?'正在连接本机资料':'网页预览 · 不读取真实微信');
  useEffect(()=>{
    if(!desktop)return;
    let disposed=false;let timer:ReturnType<typeof setTimeout>;
    async function tick(){
      try{const sync=await backend.autoSync();if(!disposed){setStatus(sync.message);void account.refresh();}}
      catch(e){if(!disposed)setStatus(errorMessage(e));}
      if(!disposed)timer=setTimeout(()=>void tick(),8000);
    }
    void tick();return()=>{disposed=true;clearTimeout(timer);};
  },[]);
  return <main className="assistant-app" inert={account.switching} aria-busy={account.switching}>
    {account.ready?<AiPage key={account.overview?.selected??''} active={!settings && !account.switching} onSettings={()=>setSettings(true)} beforeAccountSwitch={account.beforeSwitch} accountControl={<AccountMenu overview={account.overview} error={account.error} busy={account.switching} onSwitch={id=>void account.select(id)} onRefresh={()=>void account.refresh()}/>}/>:<p role="status">正在确认账号资料库…</p>}
    <div className="assistant-status" role="status">{account.overview?.selected && !account.overview.detection_error && account.overview.selected!==account.overview.live_account?'正在查看本地历史资料 · 更新内容需登录此账号':status}</div>
    {settings && <Suspense fallback={<p role="status">正在打开设置…</p>}><ModelSettings onClose={()=>setSettings(false)}/></Suspense>}
  </main>;
}
