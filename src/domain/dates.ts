import type {ContentRecord} from './types';
export function localDay(value:string):string {
  const d=new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
export function recordDay(row:ContentRecord):string {return row.record.details?.timestamp_known===false ? '' : localDay(row.record.occurred_at);}
export function dateRange(value:string):{date_from:string;date_until:string;unknown_time:boolean} {
  if(!value || value==='unknown')return {date_from:'',date_until:'',unknown_time:value==='unknown'};
  const [y,m,d]=value.split('-').map(Number);
  const from=new Date(y,m-1,d || 1);
  const until=d ? new Date(y,m-1,d+1) : new Date(y,m,1);
  return {date_from:from.toISOString(),date_until:until.toISOString(),unknown_time:false};
}
export function dateLabel(value:string):string {
  if(!value || value==='unknown')return '时间未识别';
  const [y,m,d]=value.split('-').map(Number);
  return `${y} 年 ${m} 月${d ? ` ${d} 日` : ''}`;
}
