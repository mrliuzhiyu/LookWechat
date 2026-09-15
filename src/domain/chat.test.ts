import { describe,it,expect } from 'vitest';
import { outgoing } from './chat';
import type { ContentRecord } from './types';
describe('message direction',()=>{
  it('only marks a verified account identity as self, never an absent or partial sender',()=>{
    const row={account_id:'wxid_self_a1b2',record:{details:{raw:{_sender:'wxid_self'}}}} as unknown as ContentRecord;
    expect(outgoing(row)).toBe(true);
    row.record.details!.raw!._sender='wxid_other';expect(outgoing(row)).toBe(false);
    row.record.details!.raw!._sender='';expect(outgoing(row)).toBe(false);
    row.record.details!.raw!._sender='wxid';expect(outgoing(row)).toBe(false);
  });
});
