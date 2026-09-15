import { describe,it,expect } from 'vitest';
import { bestVisual } from './Media';
import type { ContentRecord,Visual } from '../domain/types';
describe('image clarity selection',()=>{
  it('prefers the largest readable original and falls back to a real thumbnail',()=>{
    const visuals:Visual[]=[{key:'thumb',status:'ready',thumbnail:true,width:240,height:240},{key:'medium',status:'ready',width:800,height:600},{key:'large',status:'ready',width:2000,height:1600},{key:'broken',status:'unavailable',width:8000,height:8000}];
    const row={record:{details:{visuals}}} as ContentRecord;
    expect(bestVisual(row)?.key).toBe('large');
    expect(visuals[0].key).toBe('thumb');
    row.record.details!.visuals=[visuals[0],visuals[3]];
    expect(bestVisual(row)?.key).toBe('thumb');
    row.record.details!.visuals=[visuals[3]];
    expect(bestVisual(row)).toBeUndefined();
  });
});
