import type {AiEvent} from './ai';

/** One React update per frame; flush before applying the authoritative final result. */
export function createAiEventBuffer(deliver:(events:AiEvent[])=>void,
  schedule:(callback:()=>void)=>number=requestAnimationFrame,cancel:(id:number)=>void=cancelAnimationFrame){
  let events:AiEvent[]=[];let frame:number|null=null;let closed=false;
  const flush=()=>{if(frame!==null){cancel(frame);frame=null;}if(events.length){const batch=events;events=[];deliver(batch);}};
  return {
    push(event:AiEvent){if(closed)return;const last=events.at(-1);if(event.type==='delta' && last?.type==='delta')last.text+=event.text;else events.push({...event});if(frame===null)frame=schedule(flush);},
    finish(){flush();closed=true;},
    dispose(){closed=true;events=[];if(frame!==null)cancel(frame);frame=null;},
  };
}
