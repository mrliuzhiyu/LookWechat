import {useEffect,useRef,useState} from 'react';
import {CalendarDays} from 'lucide-react';
import {backend} from '../services/backend';
import {dateLabel} from '../domain/dates';
import type {DateBucket,Query} from '../domain/types';

export function DateFilter({query,value,onChange,months=false}:{query:Query;value:string;onChange:(value:string)=>void;months?:boolean}) {
  const [open,setOpen]=useState(false),[buckets,setBuckets]=useState<DateBucket[]>([]),[month,setMonth]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const scope=JSON.stringify({...query,date_from:'',date_until:'',unknown_time:false,offset:0,limit:1});
  useEffect(()=>{
    if(!open)return;
    let alive=true;setLoading(true);setError(false);
    void backend.dateBuckets(JSON.parse(scope) as Query).then(rows=>{if(alive){setBuckets(rows);setMonth(value && value!=='unknown' ? value.slice(0,7) : rows.find(r=>r.day)?.day.slice(0,7) ?? '');}}).catch(()=>{if(alive)setError(true);}).finally(()=>{if(alive)setLoading(false);});
    return ()=>{alive=false;};
  },[open,scope,value]);
  useEffect(()=>{
    if(!open)return;
    const close=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);root.current?.querySelector('button')?.focus();}};
    document.addEventListener('pointerdown',close);document.addEventListener('keydown',key);
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',key);};
  },[open]);
  const counts=new Map<string,number>();for(const b of buckets)if(b.day){const key=b.day.slice(0,7);counts.set(key,(counts.get(key) ?? 0)+b.count);}
  const available=new Map(buckets.map(b=>[b.day,b.count]));
  const choose=(v:string)=>{onChange(v);setOpen(false);};
  const [y,m]=month.split('-').map(Number);
  const leading=month ? (new Date(y,m-1,1).getDay()+6)%7 : 0;
  return <div className="date-filter" ref={root}>
    <button className="text-button date-trigger" aria-label={months ? '选择月份' : '选择日期'} aria-expanded={open} onClick={()=>setOpen(!open)}><CalendarDays size={18} strokeWidth={1.5}/>{value ? dateLabel(value) : months ? '全部月份' : '日期'}</button>
    {value && <button className="text-button" aria-label="清除日期筛选" onClick={()=>choose('')}>全部日期</button>}
    {open && <div className="date-popover" role="dialog" aria-label={months ? '月份选择' : '日期选择'}>
      {loading ? <p role="status">正在读取日期…</p> : error ? <p role="alert">日期读取失败，请重新打开</p> : <>
        {months ? <div className="month-options">{[...counts].map(([key,count])=><button key={key} onClick={()=>choose(key)} aria-pressed={value===key}>{dateLabel(key)}<span>{count} 张</span></button>)}</div> : <>
          {!!counts.size && <select aria-label="日历月份" value={month} onChange={e=>setMonth(e.target.value)}>{[...counts].map(([key])=><option key={key} value={key}>{dateLabel(key)}</option>)}</select>}
          {month && <div className="calendar-grid">{['一','二','三','四','五','六','日'].map(day=><span key={day}>{day}</span>)}{Array.from({length:leading},(_,i)=><span key={`blank${i}`}/>)}{Array.from({length:new Date(y,m,0).getDate()},(_,i)=>{const day=`${month}-${String(i+1).padStart(2,'0')}`,count=available.get(day);return <button key={day} disabled={!count} aria-label={`${day}，${count ?? 0} 条记录`} aria-pressed={day===value} onClick={()=>choose(day)}>{i+1}{!!count && <small>{count}</small>}</button>;})}</div>}
        </>}
        {!counts.size && !available.has('') && <p>当前范围没有记录</p>}
        {available.has('') && <button className="unknown-date text-button" onClick={()=>choose('unknown')}>时间未识别 · {available.get('')} 条</button>}
        <button className="text-button" onClick={()=>choose('')}>查看全部日期</button>
      </>}
    </div>}
  </div>;
}
