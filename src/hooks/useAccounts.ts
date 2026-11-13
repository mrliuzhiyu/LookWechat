import {useCallback,useRef,useState} from 'react';
import type {AccountOverview} from '../domain/types';
import {backend,desktop} from '../services/backend';
import {errorMessage} from '../stores/library';

/** Shared by the full library and the standalone AI surface. */
export function useAccounts(onChange?:(id:string)=>void){
  const [overview,setOverview]=useState<AccountOverview|null>(null);
  const [error,setError]=useState('');const [ready,setReady]=useState(!desktop);
  const [switching,setSwitching]=useState(false);const busy=useRef(false);
  const version=useRef(0);const request=useRef<Promise<void>|null>(null);
  const beforeSwitch=useRef<(()=>Promise<void>)|null>(null);
  const changed=useRef(onChange);changed.current=onChange;
  const refresh=useCallback(async()=>{
    if(request.current)return request.current;
    const v=version.current;
    const task=backend.accounts().then(value=>{
      if(v!==version.current || busy.current)return;
      setOverview(value);setError('');setReady(true);changed.current?.(value.selected??'');
    }).catch(e=>{if(v===version.current){setError(errorMessage(e));setReady(true);}}).finally(()=>{if(request.current===task)request.current=null;});
    request.current=task;return task;
  },[]);
  const select=useCallback(async(id:string)=>{
    if(busy.current)return;busy.current=true;setSwitching(true);version.current++;
    try{
      await beforeSwitch.current?.();await backend.selectAccount(id);
      setOverview(old=>old?{...old,selected:id}:old);changed.current?.(id);setError('');
    }catch(e){setError(errorMessage(e));}
    finally{busy.current=false;setSwitching(false);}
  },[]);
  return {overview,error,ready,switching,beforeSwitch,refresh,select};
}
