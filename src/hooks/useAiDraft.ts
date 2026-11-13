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
  const relocating=useRef<Promise<void>|null>(null);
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
  const open=useCallback(async(account:string,session:string,isCurrent:()=>boolean=()=>true)=>{
    const v=++version.current;
    await relocating.current;
    try{await flush();}catch(e){if(slot.current?.account===account)throw e;}
    if(v!==version.current || !mounted.current || !isCurrent())return false;
    // A failed read must not replace an existing draft with an empty one.
    // Never retain another account's draft on the new account's screen.
    if(slot.current && slot.current.account!==account){slot.current=null;value.current=emptyAiDraft();dirty.current=false;setDraft(value.current);}
    setReady(false);
    try{
      const data=account?await backend.aiDraft(account,session):emptyAiDraft();
      if(v!==version.current || !mounted.current || !isCurrent())return false;
      slot.current=account?{account,session}:null;value.current=data;dirty.current=false;
      setDraft(data);setReady(true);setStatus(data.text?'已恢复本机草稿':'');
      return true;
    }catch(e){
      if(v===version.current && mounted.current && isCurrent())setStatus('草稿读取失败，请重试');
      throw e;
    }finally{
      if(v===version.current && mounted.current)setReady(!!slot.current || !account);
    }
  },[flush]);
  // A just-created conversation acquires its ID after Started. Keep anything typed while starting.
  const relocate=useCallback((session:string)=>{
    const target=slot.current;if(!target || target.session===session)return;
    if(timer.current)clearTimeout(timer.current);
    slot.current={account:target.account,session};dirty.current=true;
    // Only remove the old copy after the destination write succeeds.
    const task=flush().then(()=>write(target,emptyAiDraft())).catch(()=>{});
    relocating.current=task;
    void task.finally(()=>{if(relocating.current===task)relocating.current=null;});
  },[flush,write]);
  const accepted=useCallback((submitted:AiDraft,session:string)=>{
    // The host has now persisted the turn. Preserve any newly typed next question.
    if(value.current===submitted)change({text:'',scope:submitted.scope});
    relocate(session);
    void flush().catch(()=>{});
  },[change,relocate,flush]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;version.current++;void flush().catch(()=>{});};},[flush]);
  return {draft,ready,status,change,open,flush,accepted};
}
