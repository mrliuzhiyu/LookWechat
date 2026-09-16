import type {AiResultBlock} from './ai';

/** Show one measured coverage section per snapshot; preserve other tool results in order. */
export function mergeDailyBlocks(blocks:AiResultBlock[]):AiResultBlock[] {
  const result:AiResultBlock[]=[];
  const positions=new Map<string,number>();
  for(const block of blocks){
    if(block.action!=='review_day'||!block.data.snapshot_id){result.push(block);continue;}
    const key=block.data.snapshot_id;
    const index=positions.get(key);
    if(index===undefined){positions.set(key,result.length);result.push(block);continue;}
    const previous=result[index];
    const rows=new Map((previous.data.records??[]).map(row=>[row.id,row]));
    for(const row of block.data.records??[])rows.set(row.id,row);
    // Re-reading an earlier page or out-of-order tool events must not rewind the cursor/count.
    const furthest=(block.data.end_offset??0)>=(previous.data.end_offset??0)?block:previous;
    const coverage=(block.data.coverage?.read_records??0)>=(previous.data.coverage?.read_records??0)?block.data.coverage:previous.data.coverage;
    result[index]={...furthest,data:{...furthest.data,coverage,records:[...rows.values()]}};
  }
  return result;
}
