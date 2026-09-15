import {listen} from '@tauri-apps/api/event';
import {desktop} from './backend';
import {useLibrary} from '../stores/library';

/** Coalesce bursts, but always run a trailing refresh after an in-flight read. */
export function subscribeLibraryUpdates():()=>void {
  if(!desktop)return ()=>{};
  let disposed=false,dirty=false,running=false;
  let timer:ReturnType<typeof setTimeout> | undefined;
  let unlisten:(()=>void) | undefined;
  async function flush(){
    if(disposed || running)return;
    dirty=false;running=true;
    try{await useLibrary.getState().refresh(true);}
    finally{running=false;if(dirty && !disposed)timer=setTimeout(()=>void flush(),250);}
  }
  void listen('library-updated',()=>{dirty=true;if(!running){clearTimeout(timer);timer=setTimeout(()=>void flush(),250);}}).then(stop=>{if(disposed)stop();else unlisten=stop;}).catch(()=>{/* Status polling remains a fallback if the host event subscription fails. */});
  return ()=>{disposed=true;clearTimeout(timer);unlisten?.();};
}
