export interface TextMatch {start:number;end:number}
// RegExp offsets retain the original UTF-16 positions used by text layers.
export function findTextMatches(text:string,query:string,limit=10000):TextMatch[] {
  if(!query || limit<=0)return [];
  const expression=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
  const matches:TextMatch[]=[];
  for(const match of text.matchAll(expression)){matches.push({start:match.index,end:match.index+match[0].length});if(matches.length>=limit)break;}
  return matches;
}
