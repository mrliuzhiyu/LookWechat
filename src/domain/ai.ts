export interface ModelSettings {base_url:string;model:string;protocol:'chat_completions'|'responses';max_steps:number;max_output_tokens:number;has_api_key:boolean}
export type SettingsInput=Omit<ModelSettings,'has_api_key'> & {api_key?:string|null};
export interface Citation {id:string;conversation_name:string;sender:string;occurred_at:string;text:string}
export interface AiArtifact {id:string;title:string;content:string}
export interface AiRecordPreview extends Citation {title?:string;kind?:string;text_truncated?:boolean}
export interface AiResultBlock {id:string;action:string;title:string;data:{records?:AiRecordPreview[];record?:AiRecordPreview;conversations?:{conversation_id:string;name:string;count:number;last_at:string}[];total?:number;returned?:number;has_more?:boolean;truncated?:boolean;scope?:string;next_offset?:number;next_cursor?:{before_at:string;before_id:string};next_query?:unknown}}
export interface AiResult {state:'running'|'completed'|'failed'|'cancelled'|'interrupted';text:string;citations:Citation[];blocks?:AiResultBlock[];artifacts:AiArtifact[];steps:string[];error:string|null;input_tokens:number;output_tokens:number}
export interface AiSession {id:string;title:string;updated_at:string}
export interface AiTurn {id:string;prompt:string;result:AiResult}
export interface AiSelection {record_id?:string;block_id?:string;run_id?:string;conversation_id?:string}
export interface AiRequest {runId:string;sessionId:string|null;prompt:string;selection?:AiSelection}
export type AiEvent={type:'started';session_id:string}|{type:'delta';text:string}|{type:'step';message:string}|{type:'sources';citations:Citation[]}|{type:'document';artifact:AiArtifact}|{type:'result';block:AiResultBlock};
export const emptyAiResult=():AiResult=>({state:'running',text:'',citations:[],artifacts:[],steps:[],error:null,input_tokens:0,output_tokens:0});
export function applyAiEvent(result:AiResult,event:AiEvent):AiResult {
  if(event.type==='delta')return {...result,text:result.text+event.text};
  if(event.type==='step')return {...result,steps:[...result.steps,event.message]};
  if(event.type==='sources'){const map=new Map(result.citations.map(c=>[c.id,c]));event.citations.forEach(c=>map.set(c.id,c));return {...result,citations:[...map.values()]};}
  if(event.type==='document')return {...result,artifacts:[...result.artifacts.filter(a=>a.id!==event.artifact.id),event.artifact]};
  if(event.type==='result')return {...result,blocks:[...(result.blocks??[]).filter(b=>b.id!==event.block.id),event.block]};
  return result;
}

export const aiCapabilities = [
  {label:'今天干了啥',description:'回顾今天的讨论、进展和待办',prompt:'今天干了啥？请查询今天已导入的记录，按事项整理进展、待办和待确认信息，附上来源，说明实际覆盖范围。'},
  {label:'找资料',description:'文件、链接、图片和分享出处',prompt:'列出最近分享的文件和链接，说明来源与时间。'},
  {label:'整理待办',description:'谁提的、什么时候、还缺什么',prompt:'整理这周与我有关的待办，区分明确安排与待确认事项，附上消息来源。'},
  {label:'查看会话',description:'直接列出，再继续查看消息',prompt:'列出最近的会话，让我在这里选择要查看的内容。'},
  {label:'微信收藏',description:'查找已导入的收藏内容',prompt:'列出已导入的微信收藏，附上来源。'},
  {label:'本地标记',description:'查找收藏和已标记的记录',prompt:'列出微信收藏或本地标记的记录，附上来源。'},
  {label:'图片与音视频',description:'找出记录，在对话内查看或播放',prompt:'分别列出最近的图片、视频和语音记录，附上来源。不要推测尚未理解的媒体内容。'},
  {label:'朋友圈',description:'查看已导入的本地时间线',prompt:'列出最近已导入的朋友圈内容，说明覆盖范围。'},
  {label:'生成报告',description:'整理、阅读、保存都在对话里',prompt:'汇总这周的重要讨论并生成 Markdown 报告，附上核实过的来源和覆盖范围。'},
  {label:'能力与范围',description:'查看目前能做什么',prompt:'列出你现在可用的功能、数据来源和未支持的能力。'},
];
export function aiTime(value:string){const time=Date.parse(value);return Number.isFinite(time)?new Date(time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'时间未识别';}
