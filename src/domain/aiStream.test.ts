import {describe,it,expect,vi} from 'vitest';
import {createAiEventBuffer} from './aiStream';
import {applyAiEvent,emptyAiResult,type AiEvent} from './ai';

describe('AI stream buffer',()=>{
  it('batches fragments without reordering tools and flushes the last frame once',()=>{
    const deliver=vi.fn();const schedule=vi.fn(()=>7);const cancel=vi.fn();
    const buffer=createAiEventBuffer(deliver,schedule,cancel);
    buffer.push({type:'delta',text:'人工'});buffer.push({type:'delta',text:'回答'});
    buffer.push({type:'step',message:'人工检索'});buffer.push({type:'delta',text:'。'});
    expect(schedule).toHaveBeenCalledTimes(1);expect(deliver).not.toHaveBeenCalled();
    buffer.finish();buffer.finish();buffer.push({type:'delta',text:'迟到'});
    expect(deliver).toHaveBeenCalledTimes(1);expect(cancel).toHaveBeenCalledWith(7);
    const events=deliver.mock.calls[0][0] as AiEvent[];
    expect(events).toHaveLength(3);const result=events.reduce(applyAiEvent,emptyAiResult());
    expect(result.text).toBe('人工回答。');expect(result.steps).toEqual(['人工检索']);
  });
  it('drops events after unmount or session disposal',()=>{
    const deliver=vi.fn();let callback:()=>void=()=>{};
    const buffer=createAiEventBuffer(deliver,fn=>{callback=fn;return 1;},()=>{});
    buffer.push({type:'delta',text:'人工旧任务'});buffer.dispose();callback();
    buffer.push({type:'delta',text:'迟到'});expect(deliver).not.toHaveBeenCalled();
  });
});
