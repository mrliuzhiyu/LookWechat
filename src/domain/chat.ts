import type { ContentRecord } from './types';

export function outgoing(row:ContentRecord):boolean {
  const raw=row.record.details?.raw;
  const sender=row.record.details?.sender_id ?? (typeof raw?._sender==='string' ? raw._sender : '');
  if(!sender)return false;
  return row.account_id===sender || (row.account_id.startsWith(sender+'_') && /^[a-zA-Z0-9]{4}$/.test(row.account_id.slice(sender.length+1)));
}

export function conversationTime(value:string):string {
  const day=new Date(value),now=new Date();
  return day.toDateString()===now.toDateString() ? new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'}).format(day) : new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'}).format(day);
}
