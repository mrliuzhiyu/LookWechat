import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import type {ContentRecord} from '../domain/types';

interface Options {
  rows:ContentRecord[]; followLatest:boolean; fromStart:boolean; anchor?:string;
  loadOlder?:()=>Promise<void>; hasMore:boolean; loadingOlder:boolean; historyError?:string | null;
}

export function useChatScroll({rows,followLatest,fromStart,anchor,loadOlder,hasMore,loadingOlder,historyError}:Options) {
  const container=useRef<HTMLDivElement>(null),content=useRef<HTMLDivElement>(null),top=useRef<HTMLDivElement>(null);
  const snapshot=useRef<{id:string;offset:number} | null>(null);
  const nearBottom=useRef(true),initialized=useRef(false),known=useRef(new Set<string>()),latest=useRef(-Infinity);
  const [unread,setUnread]=useState(false);
  const capture=useCallback(()=>{
    const node=container.current;if(!node)return;
    nearBottom.current=node.scrollHeight-node.scrollTop-node.clientHeight<80;
    const edge=node.getBoundingClientRect().top;
    const messages=node.querySelectorAll<HTMLElement>('[data-message-id]');
    let low=0,high=messages.length;
    while(low<high){const mid=(low+high)>>>1;if(messages[mid].getBoundingClientRect().bottom<=edge+1)low=mid+1;else high=mid;}
    const visible=messages[low];
    snapshot.current=visible ? {id:visible.dataset.messageId!,offset:visible.getBoundingClientRect().top-edge} : null;
  },[]);
  const restore=useCallback(()=>{
    const node=container.current;if(!node)return;
    if(nearBottom.current && followLatest)node.scrollTop=node.scrollHeight;
    else if(snapshot.current){
      const saved=snapshot.current;
      const row=[...node.querySelectorAll<HTMLElement>('[data-message-id]')].find(row=>row.dataset.messageId===saved.id);
      if(row)node.scrollTop+=row.getBoundingClientRect().top-node.getBoundingClientRect().top-saved.offset;
    }
    capture();
  },[capture,followLatest]);
  useLayoutEffect(()=>{
    const node=container.current;if(!node || !rows.length)return;
    if(!initialized.current){
      initialized.current=true;
      if(anchor){[...node.querySelectorAll<HTMLElement>('[data-message-id]')].find(row=>row.dataset.messageId===anchor)?.scrollIntoView({block:'center'});}
      else node.scrollTop=fromStart ? 0 : node.scrollHeight;
      capture();
    }else{
      const incoming=rows.some(row=>!known.current.has(row.id) && Date.parse(row.record.occurred_at)>=latest.current);
      if(incoming && followLatest && !nearBottom.current)setUnread(true);
      restore();
    }
    known.current=new Set(rows.map(row=>row.id));
    latest.current=Date.parse(rows.at(-1)!.record.occurred_at);
  },[rows,anchor,fromStart,followLatest,capture,restore]);
  // Lazy images can grow after prepend. Keep the same visible bubble pinned.
  useLayoutEffect(()=>{
    const body=content.current;if(!body)return;
    const observer=new ResizeObserver(()=>{if(initialized.current)restore();});
    observer.observe(body);return ()=>observer.disconnect();
  },[restore]);
  useLayoutEffect(()=>{
    if(!loadOlder || !hasMore || loadingOlder || historyError)return;
    const node=container.current,sentinel=top.current;if(!node || !sentinel)return;
    const observer=new IntersectionObserver(entries=>{
      if(initialized.current && entries.some(entry=>entry.isIntersecting))void loadOlder();
    },{root:node,rootMargin:'240px 0px 0px',threshold:0});
    observer.observe(sentinel);return ()=>observer.disconnect();
  },[loadOlder,hasMore,loadingOlder,historyError]);
  const onScroll=()=>{capture();if(nearBottom.current)setUnread(false);};
  const retryAtTop=()=>{if(historyError && container.current && container.current.scrollTop<240)void loadOlder?.();};
  const jumpLatest=()=>{if(container.current)container.current.scrollTop=container.current.scrollHeight;setUnread(false);capture();};
  return {container,content,top,onScroll,retryAtTop,unread,jumpLatest};
}
