import {useEffect,useRef,useState} from 'react';
import {Check,ChevronDown} from 'lucide-react';
import {Avatar} from './Media';
import type {AccountOverview} from '../domain/types';
import {backend,desktop} from '../services/backend';

export function AccountMenu({overview,error,busy,onSwitch,onRefresh}:{overview:AccountOverview|null;error:string;busy:boolean;onSwitch:(id:string)=>void;onRefresh:()=>void}){
  const [open,setOpen]=useState(false);const root=useRef<HTMLDivElement>(null);const trigger=useRef<HTMLButtonElement>(null);
  const current=overview?.accounts.find(a=>a.account_id===overview.selected);
  useEffect(()=>{
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape' && open){setOpen(false);trigger.current?.focus();}};
    window.addEventListener('pointerdown',outside);window.addEventListener('keydown',escape);
    return()=>{window.removeEventListener('pointerdown',outside);window.removeEventListener('keydown',escape);};
  },[open]);
  useEffect(()=>{setOpen(false);},[overview?.selected]);
  const status=!desktop?'网页示例':overview?.detection_error?'登录状态待确认':current?.account_id===overview?.live_account?'微信已登录':current?'本地历史资料':'选择账号';
  return <div className="account-menu" ref={root}>
    <button ref={trigger} className="account-trigger" aria-label="切换账号资料库" aria-expanded={open} disabled={busy} onClick={()=>{setOpen(!open);if(!open)onRefresh();}}>
      <Avatar key={current?.avatar_path??current?.account_id??'empty'} path={current?.avatar_path??undefined} name={current?.name??'微信账号'}/>
      <span><strong>{busy?'正在切换…':current?.name??(desktop?'微信账号':'网页预览')}</strong><small>{status}</small></span><ChevronDown size={14}/>
    </button>
    {open && <section className="account-popover" aria-label="账号资料库">
      <h2>切换资料库</h2><p>聊天、资料、收藏与 AI 一起切换</p>
      {error && <p role="alert">{error}</p>}
      {overview?.detection_error && <p role="status">{overview.detection_error}</p>}
      <div className="account-options">{overview?.accounts.map(account=><button key={account.account_id} className="account-option" aria-pressed={account.account_id===overview.selected} disabled={busy} onClick={()=>account.account_id!==overview.selected?onSwitch(account.account_id):setOpen(false)}>
        <Avatar path={account.avatar_path??undefined} name={account.name}/><span><strong>{account.name}</strong><small>{account.account_id}</small><small>{account.account_id===overview.live_account?'微信已登录':overview.detection_error?'登录状态待确认':'本地历史资料'} · {account.records.toLocaleString()} 条记录</small></span>{account.account_id===overview.selected && <Check size={16}/>}
      </button>)}</div>
      {!overview?.accounts.length && <p>{desktop?'在电脑微信登录后，账号会自动出现在这里。':'网页预览不连接真实微信账号。'}</p>}
      <p className="account-help">新消息与缺失附件需对应账号在官方微信中登录。此处只切换查看范围。</p>
      {desktop && <div className="account-actions"><button onClick={()=>void backend.openWechat().catch(onRefresh)}>打开微信</button><button onClick={onRefresh}>刷新账号</button></div>}
    </section>}
  </div>;
}
