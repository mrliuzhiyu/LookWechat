import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import type {ContentRecord} from '../domain/types';
import {compareRecords,feedKey} from '../domain/message-pages';

interface Options {
  rows:ContentRecord[]; view:string; scope:string; enabled:boolean;
  hasMore:boolean; loading:boolean; error:string|null; loadMore:()=>Promise<void>;
}

/** Shared scroll behavior for the material list and the month grid. */
export function useFeedScroll({rows,view,scope,enabled,hasMore,loading,error,loadMore}:Options) {
  const container=useRef<HTMLDivElement>(null),bottom=useRef<HTMLDivElement>(null);
  const anchors=useRef<{key:string;offset:number}[]>([]),nearTop=useRef(true);
  const currentScope=useRef(''),first=useRef<ContentRecord|undefined>(undefined);
  const [hasNew,setHasNew]=useState(false);
  const capture=useCallback(()=>{
    const root=container.current;if(!root || !root.clientHeight)return;
    nearTop.current=root.scrollTop<40;
    const edge=root.getBoundingClientRect().top;
    const elements=root.querySelectorAll<HTMLElement>('[data-feed-key]');
    let low=0,high=elements.length;
    while(low<high){const mid=(low+high)>>>1;if(elements[mid].getBoundingClientRect().bottom<=edge+1)low=mid+1;else high=mid;}
    anchors.current=[];
    for(let i=low;i<Math.min(low+8,elements.length);i++){
      const el=elements[i];anchors.current.push({key:el.dataset.feedKey!,offset:el.getBoundingClientRect().top-edge});
    }
  },[]);
  const restore=useCallback(()=>{
    const root=container.current;if(!root || !root.clientHeight)return;
    if(nearTop.current)root.scrollTop=0;
    else {
      const elements=new Map([...root.querySelectorAll<HTMLElement>('[data-feed-key]')].map(el=>[el.dataset.feedKey!,el]));
      for(const anchor of anchors.current){const el=elements.get(anchor.key);if(el){root.scrollTop+=el.getBoundingClientRect().top-root.getBoundingClientRect().top-anchor.offset;break;}}
    }
    capture();
  },[capture]);
  useLayoutEffect(()=>{
    if(!enabled || !container.current)return;
    if(currentScope.current!==scope){
      currentScope.current=scope;container.current.scrollTop=0;anchors.current=[];nearTop.current=true;setHasNew(false);capture();
    }else{
      if(first.current && rows[0] && feedKey(first.current,view)!==feedKey(rows[0],view) && compareRecords(rows[0],first.current)<0 && !nearTop.current)setHasNew(true);
      restore();
    }
    first.current=rows[0];
  },[rows,scope,enabled,view,capture,restore]);
  useLayoutEffect(()=>{
    const root=container.current;if(!enabled || !root)return;
    const observer=new ResizeObserver(restore);
    observer.observe(root);
    root.querySelectorAll('[data-feed-key]').forEach(el=>observer.observe(el));
    return ()=>observer.disconnect();
  },[rows,scope,enabled,restore]);
  useLayoutEffect(()=>{
    const root=container.current,sentinel=bottom.current;
    if(!enabled || !root || !sentinel || loading || error || !hasMore)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))void loadMore();},{root,rootMargin:'0px 0px 400px 0px'});
    observer.observe(sentinel);return ()=>observer.disconnect();
  },[enabled,scope,hasMore,loading,error,loadMore,rows]);
  const onScroll=()=>{if(enabled){capture();if(nearTop.current)setHasNew(false);}};
  const retry=()=>{const root=container.current;if(enabled && error && root && root.scrollHeight-root.scrollTop-root.clientHeight<500)void loadMore();};
  const jumpTop=()=>{if(container.current)container.current.scrollTop=0;setHasNew(false);capture();};
  return {container,bottom,onScroll,retry,hasNew,jumpTop};
}
