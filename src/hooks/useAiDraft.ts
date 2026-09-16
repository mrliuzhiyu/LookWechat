import {useCallback,useEffect,useRef,useState} from 'react';
import {backend} from '../services/backend';
import {emptyAiDraft,type AiDraft} from '../domain/ai';

/** Drafts stay in the Rust-owned database. Writes are ordered even across session changes. */
export function useAiDraft(onError:(message:string)=>void){
  const [draft,setDraft]=useState<AiDraft>(emptyAiDraft);
  const [ready,setReady]=useState(false);
  const [status,setStatus]=useState('');
  const slot=useRef<{account:string;session:string}|null>(null);
  const value=useRef(draft);const dirty=useRef(false);const version=useRef(0);
  const queue=useRef<Promise<void>>(Promise.resolve());const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const pending=useRef<Promise<void>|null>(null);
  const mounted=useRef(true);const error=useRef(onError);error.current=onError;
  const write=useCallback((target:{account:string;session:string},data:AiDraft)=>{
    const task=queue.current.then(()=>backend.aiSaveDraft(target.account,target.session,data));
    queue.current=task.catch(()=>{});return task;
  },[]);
  const flush=useCallback(async()=>{
    if(timer.current){clearTimeout(timer.current);timer.current=null;}
    const target=slot.current;const data=value.current;
    if(!target || !dirty.current)return pending.current??queue.current;
    dirty.current=false;
    const task=write(target,data).then(()=>{if(mounted.current && slot.current===target && value.current===data)setStatus('草稿已保存');},e=>{if(slot.current===target && value.current===data)dirty.current=true;if(mounted.current){setStatus('草稿未保存');error.current('草稿保存失败，当前输入仍保留，请稍后重试');}throw e;});
    pending.current=task;try{await task;}finally{if(pending.current===task)pending.current=null;}
  },[write]);
  const change=useCallback((next:AiDraft)=>{
    value.current=next;dirty.current=true;setDraft(next);setStatus('');
    if(timer.current)clearTimeout(timer.current);
    timer.current=setTimeout(()=>{void flush().catch(()=>{});},800);
  },[flush]);
  const open=useCallback(async(account:string,session:string)=>{
    try{await flush();}catch(e){if(slot.current?.account===account)throw e;}
    const v=++version.current;setReady(false);
    const data=account?await backend.aiDraft(account,session):emptyAiDraft();
    if(v!==version.current || !mounted.current)return;
    slot.current=account?{account,session}:null;value.current=data;dirty.current=false;
    setDraft(data);setReady(true);setStatus(data.text?'已恢复本机草稿':'');
  },[flush]);
  // A just-created conversation acquires its ID after Started. Keep anything typed while starting.
  const relocate=useCallback((session:string)=>{
    const target=slot.current;if(!target || target.session===session)return;
    if(timer.current)clearTimeout(timer.current);
    void write(target,emptyAiDraft()).catch(()=>{if(mounted.current)error.current('旧草稿清理失败');});
    slot.current={account:target.account,session};dirty.current=true;
    void flush().catch(()=>{});
  },[flush,write]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;version.current++;void flush().catch(()=>{});};},[flush]);
  return {draft,ready,status,change,open,flush,relocate};
}
