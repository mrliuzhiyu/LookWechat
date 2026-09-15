import type {ContentRecord, Query} from './types';

export function beforeMessage(query:Query, row:ContentRecord):Query {
  return {...query,offset:0,limit:60,before_at:row.record.occurred_at,before_id:row.id};
}

/** Match SQLite's time DESC / id ASC order, with fresh rows winning overlap. */
export function mergeMessages(existing:ContentRecord[], fresh:ContentRecord[]):ContentRecord[] {
  const records=new Map(existing.map(row=>[row.id,row]));
  for(const row of fresh)records.set(row.id,row);
  return [...records.values()].sort((a,b)=>Date.parse(b.record.occurred_at)-Date.parse(a.record.occurred_at) || (a.id<b.id ? -1 : a.id>b.id ? 1 : 0));
}

export function compareRecords(a:ContentRecord,b:ContentRecord):number {
  return Date.parse(b.record.occurred_at)-Date.parse(a.record.occurred_at) || (a.id<b.id ? -1 : a.id>b.id ? 1 : 0);
}
export function feedKey(row:ContentRecord,view?:string):string {
  const asset=row.record.details?.asset_key;
  return view==='materials' && asset ? JSON.stringify([row.source,row.account_id,asset]) : row.id;
}
export function mergeFeed(existing:ContentRecord[],fresh:ContentRecord[],view?:string):ContentRecord[] {
  const seen=new Set<string>();
  return mergeMessages(existing,fresh).filter(row=>{const key=feedKey(row,view);if(seen.has(key))return false;seen.add(key);return true;});
}
