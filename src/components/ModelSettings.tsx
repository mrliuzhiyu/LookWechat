import {useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import {backend,desktop} from '../services/backend';
import type {ModelSettings as Settings} from '../domain/ai';
import {errorMessage} from '../stores/library';

export function ModelSettings({onClose}:{onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [config,setConfig]=useState<Settings|null>(null);
  const [key,setKey]=useState('');const [clearKey,setClearKey]=useState(false);
  const [phase,setPhase]=useState<'idle'|'saving'|'testing'>('idle');const [message,setMessage]=useState('');
  const busy=phase!=='idle';const testRun=useRef<string|null>(null);
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;dialog.current?.showModal();void backend.aiSettings().then(v=>{if(alive.current)setConfig(v);}).catch(e=>{if(alive.current)setMessage(errorMessage(e));});return()=>{alive.current=false;if(testRun.current)void backend.aiCancel(testRun.current).catch(()=>{});};},[]);
  function close(){if(phase==='saving')return;onClose();}
  async function save(test=false){
    if(!config || busy)return;setPhase('saving');setMessage('正在保存设置…');
    let didSave=false;
    try{
      const {has_api_key:_,...fields}=config;
      const saved=await backend.aiSaveSettings({...fields,api_key:clearKey?'':key||null});
      didSave=true;
      if(alive.current){setConfig(saved);setKey('');setClearKey(false);setMessage(test?'正在验证流式输出和工具调用…':'模型设置已保存');}
      if(test && alive.current){
        const id=crypto.randomUUID();testRun.current=id;setPhase('testing');
        const result=await backend.aiTestConnection(id,()=>{
          // Closing before the host starts must also cancel the late-started test.
          if(!alive.current)void backend.aiCancel(id).catch(()=>{});
        });
        if(alive.current)setMessage(result);
      }
    }catch(e){if(alive.current)setMessage(`${didSave?'设置已保存，但连接测试未通过：':'设置未保存：'}${errorMessage(e)}`);}
    finally{testRun.current=null;if(alive.current)setPhase('idle');}
  }
  return <dialog className="model-settings" aria-label="模型设置" ref={dialog} onCancel={event=>{event.preventDefault();close();}}>
    <header><div><h2>模型设置</h2><p>连接你使用的模型服务</p></div><button className="icon-button" aria-label="关闭设置" disabled={phase==='saving'} onClick={close}><X/></button></header>
    {!desktop && <p className="ai-note">网页仅供预览。请在桌面应用中保存 API 设置。</p>}
    {config && <form onSubmit={event=>{event.preventDefault();void save();}}>
      <fieldset disabled={busy || !desktop}>
        <label>API 地址<input type="url" value={config.base_url} placeholder="https://api.example.com/v1" required onChange={e=>setConfig({...config,base_url:e.target.value})}/></label>
        <label>API Key<input type="password" autoComplete="off" spellCheck={false} value={key} placeholder={config.has_api_key?'已保存 · 留空保留原密钥':'输入密钥；无鉴权的本地服务可留空'} onChange={e=>{setKey(e.target.value);setClearKey(false);}}/></label>
        {config.has_api_key && <label className="ai-check"><input type="checkbox" checked={clearKey} onChange={e=>{setClearKey(e.target.checked);setKey('');}}/>清除已保存的密钥</label>}
        <label>模型名称<input value={config.model} placeholder="填写精确模型 ID，例如 glm-4.7" required maxLength={200} onChange={e=>setConfig({...config,model:e.target.value})}/></label>
        <label>接口协议<select value={config.protocol} onChange={e=>setConfig({...config,protocol:e.target.value as Settings['protocol']})}><option value="chat_completions">OpenAI 兼容 · Chat Completions</option><option value="responses">OpenAI Responses</option></select></label>
        <details><summary>执行限制</summary><div className="ai-setting-grid"><label>最大执行步数<input type="number" min={2} max={30} value={config.max_steps} onChange={e=>setConfig({...config,max_steps:Number(e.target.value)})}/></label><label>单步最大输出 tokens<input type="number" min={256} max={16384} value={config.max_output_tokens} onChange={e=>setConfig({...config,max_output_tokens:Number(e.target.value)})}/></label></div></details>
      </fieldset>
      <p className="ai-note">任务在本机运行。使用远程 API 时，问题和检索到的相关聊天片段会发送至上方地址。密钥保存在系统凭据存储中，不进入聊天库或日志。</p>
      <p className="ai-note">测试连接仅发送人工测试文本，会验证流式输出和工具调用，并可能产生少量 API 费用。</p>
      <p role="status" className="ai-settings-status">{message}</p>
      {phase==='testing' && <p className="ai-note">正在测试连接，可关闭窗口停止测试；已保存的设置会保留。</p>}
      <footer><button type="button" className="ai-secondary" disabled={busy || !desktop} onClick={()=>void save(true)}>{busy?'正在处理…':'保存并测试连接'}</button><button className="ai-primary" disabled={busy || !desktop} type="submit">保存设置</button></footer>
    </form>}
    {!config && <p role="status">{message||'正在读取设置…'}</p>}
  </dialog>;
}
