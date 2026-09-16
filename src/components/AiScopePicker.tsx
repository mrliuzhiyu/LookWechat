import {useEffect,useState} from 'react';
import {backend} from '../services/backend';
import {emptyAiScope,type AiScope} from '../domain/ai';
import type {Conversation} from '../domain/types';

export function scopeDay(value:string,end=false){if(!value)return '';const d=new Date(value);if(end)d.setDate(d.getDate()-1);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
export function scopeBoundary(day:string,end=false){if(!day)return '';const d=new Date(`${day}T00:00:00`);if(end)d.setDate(d.getDate()+1);return d.toISOString();}
export function AiScopePicker({scope,onChange,account,disabled}:{scope:AiScope;onChange:(scope:AiScope)=>void;account:string;disabled:boolean}){
  const [open,setOpen]=useState(false);const [rooms,setRooms]=useState<Conversation[]>([]);const [error,setError]=useState('');
  const [search,setSearch]=useState('');
  useEffect(()=>{if(!open || !account)return;let valid=true;setError('');const timer=setTimeout(()=>{void backend.conversations(search).then(rows=>{if(valid)setRooms(rows.filter(r=>r.account_id===account));}).catch(()=>{if(valid)setError('会话列表暂不可用，可稍后重新展开');});},200);return()=>{valid=false;clearTimeout(timer);};},[open,account,search]);
  const filtered=!!(scope.conversation_id||scope.date_from||scope.date_until);
  return <div className="ai-scope-control"><button type="button" disabled={disabled} aria-expanded={open} onClick={()=>setOpen(!open)}>检索范围 · {filtered?'已限定':'全部已导入'}</button>
    {open && <fieldset className="ai-scope-picker" disabled={disabled}><legend>本次提问的检索范围</legend>
      <label>查找会话<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="输入会话名称"/></label>
      <label>会话<select value={scope.conversation_id} onChange={e=>onChange({...scope,conversation_id:e.target.value})}><option value="">全部会话</option>{scope.conversation_id && !rooms.some(r=>r.conversation_id===scope.conversation_id) && <option value={scope.conversation_id}>已选会话</option>}{rooms.map(r=><option key={r.conversation_id} value={r.conversation_id}>{r.name}</option>)}</select></label>
      <label>开始日期<input type="date" value={scopeDay(scope.date_from)} max={scopeDay(scope.date_until,true)||undefined} onChange={e=>onChange({...scope,date_from:scopeBoundary(e.target.value)})}/></label>
      <label>结束日期<input type="date" value={scopeDay(scope.date_until,true)} min={scopeDay(scope.date_from)||undefined} onChange={e=>onChange({...scope,date_until:scopeBoundary(e.target.value,true)})}/></label>
      {error && <p role="alert">{error}</p>}<p>日期包含当天，按本机时区计算。范围由本机检索工具强制执行。</p>
      <footer><button type="button" onClick={()=>onChange(emptyAiScope())}>清除限制</button><button type="button" onClick={()=>setOpen(false)}>完成</button></footer>
    </fieldset>}
  </div>;
}
