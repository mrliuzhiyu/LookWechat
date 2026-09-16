import type {AiResultBlock} from './ai';

export function mergeDocumentSearchBlocks(blocks:AiResultBlock[]):AiResultBlock[]{
  const result:AiResultBlock[]=[];const positions=new Map<string,number>();
  for(const block of blocks){
    if(block.action!=='search_documents'||!block.data.search_key){result.push(block);continue;}
    const index=positions.get(block.data.search_key);
    if(index===undefined){positions.set(block.data.search_key,result.length);result.push(block);continue;}
    const batches=new Map((result[index].data.documents??[]).map(doc=>[JSON.stringify([doc.record.id,doc.sha256,doc.start_page,doc.start_offset,doc.status]),doc]));
    for(const doc of block.data.documents??[])batches.set(JSON.stringify([doc.record.id,doc.sha256,doc.start_page,doc.start_offset,doc.status]),doc);
    result[index]={...block,data:{...block.data,documents:[...batches.values()]}};
  }
  return result;
}
