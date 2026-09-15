import {useEffect,useRef,useState,type ReactNode} from 'react';
import {backend} from '../services/backend';
import {dateLabel,recordDay} from '../domain/dates';
import type {ContentRecord,Page,Query} from '../domain/types';
import {ImageThumb,RecordImageViewer} from './Media';
import {beforeMessage,feedKey,mergeFeed} from '../domain/message-pages';

export function Album({page,view,onOpen,footer}:{page:Page;view:string;onOpen:(row:ContentRecord)=>void;footer:ReactNode}) {
  const groups=new Map<string,ContentRecord[]>();
  for(const row of page.records){const month=recordDay(row).slice(0,7);groups.set(month,[...(groups.get(month) ?? []),row]);}
  return <section className="album" aria-label="月度相册">
    {[...groups].map(([month,rows])=><section className="album-month" key={month}><h2>{dateLabel(month)}<span>已加载 {rows.length} 张</span></h2><div className="album-grid">{rows.map(row=><button key={feedKey(row,view)} data-feed-key={feedKey(row,view)} className="album-item" aria-label={`查看图片：${row.record.title || '微信图片'}`} onClick={()=>onOpen(row)}><ImageThumb row={row}/><span>{row.record.conversation_name}</span><time>{recordDay(row) || '时间未识别'}</time></button>)}</div></section>)}
    {!page.records.length && <p className="empty">当前范围没有图片</p>}
    {footer}
  </section>;
}

export function AlbumViewer({row,page,query,onClose,onContext}:{row:ContentRecord;page:Page;query:Query;onClose:()=>void;onContext:(row:ContentRecord)=>void}) {
  const [current,setCurrent]=useState(row),[position,setPosition]=useState(page.records.findIndex(r=>r.id===row.id)),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const cache=useRef(page),locked=useRef(false),alive=useRef(true);
  useEffect(()=>{const focus=document.activeElement as HTMLElement | null;alive.current=true;return ()=>{alive.current=false;focus?.focus({preventScroll:true});};},[]);
  async function move(delta:number){
    const next=position+delta;if(locked.current || next<0 || next>=cache.current.total)return;
    locked.current=true;setBusy(true);setError('');
    try{
      if(next>=cache.current.records.length){
        const last=cache.current.records.at(-1)!;
        const fetched=await backend.query(beforeMessage(query,last));if(!alive.current)return;
        // Keep already browsed identities fixed while the library changes behind the viewer.
        const known=new Set(cache.current.records.map(r=>feedKey(r,query.view)));
        const fresh=mergeFeed([],fetched.records,query.view).filter(r=>!known.has(feedKey(r,query.view)));
        const records=[...cache.current.records,...fresh];
        cache.current={records,total:fetched.records.length<60 ? records.length : Math.max(records.length,fetched.total)};
      }
      const record=cache.current.records[next];
      if(!record){setError('图片列表已更新，请关闭后重新打开');return;}
      setCurrent(record);setPosition(next);
    }catch{if(alive.current)setError('图片读取失败，请重试');}
    finally{locked.current=false;if(alive.current)setBusy(false);}
  }
  return <RecordImageViewer key={current.id} row={current} onClose={onClose} navigation={{position:position+1,total:cache.current.total,busy,error,onPrevious:()=>void move(-1),onNext:()=>void move(1),onContext:()=>onContext(current)}}/>;
}
