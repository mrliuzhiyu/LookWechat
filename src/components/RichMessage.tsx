import type { ContentRecord, RichItem } from '../domain/types';
import { MessageText } from './MessageText';
import { useState } from 'react';
import { backend } from '../services/backend';
import { RecordImageViewer } from './Media';
import { PlaybackViewer } from './Playback';
import { DocumentViewer } from './Documents';
import { errorMessage } from '../stores/library';

function itemLabel(kind:string) {return ({image:'图片',video:'视频',audio:'语音',file:'文件',link:'链接',location:'位置',forward:'合并聊天'} as Record<string,string>)[kind] || '消息';}
export function RichMessage({row,expanded=false}:{row:ContentRecord;expanded?:boolean}) {
  const rich=row.record.details?.rich;
  if(!rich)return <MessageText text={row.record.kind==='text'?row.record.text:row.record.title}/>;
  if(rich.type==='quote')return <span className="rich-message"><MessageText text={row.record.text}/><span className="quoted-message"><MessageText text={`${rich.sender?rich.sender+'：':''}${rich.text||'引用的内容未保存在本条消息中'}`}/></span></span>;
  if(rich.type==='forward')return <span className="rich-message"><strong>{rich.title||'合并聊天记录'}</strong><ForwardItems row={row} path={[]} items={expanded?rich.items||[]:(rich.items||[]).slice(0,3)} expanded={expanded}/><small>{rich.truncated?'仅展示前 200 条，完整原文已保留':`${rich.items?.length||0} 条记录`}{!expanded?' · 点击展开':''}</small></span>;
  if(rich.type==='location')return <span className="rich-message"><strong>{rich.title||'位置'}</strong><MessageText text={rich.text||'地址未提供'}/>{expanded && <small>{rich.latitude}, {rich.longitude}</small>}</span>;
  if(rich.type==='contact')return <span className="rich-message"><strong>{rich.title||'联系人名片'}</strong><span>{rich.alias||rich.username}</span>{expanded && <><span>{rich.region}</span><MessageText text={rich.text||''}/></>}</span>;
  if(['transfer','redpacket','miniapp','channel'].includes(rich.type))return <span className="rich-message"><strong>{rich.title||row.record.title}</strong>{rich.sender && <small>{rich.sender}</small>}<MessageText text={rich.text||row.record.text}/>{expanded && ['channel','miniapp'].includes(rich.type) && <small>微信专有内容；有网页链接时可打开，应用内交互请在微信中查看。</small>}</span>;
  return <MessageText text={row.record.text||row.record.title}/>;
}
function ForwardItems({row,path,items,expanded}:{row:ContentRecord;path:number[];items:RichItem[];expanded:boolean}) {
  const [selected,setSelected]=useState<ContentRecord|null>(null);const [error,setError]=useState('');
  function open(item:RichItem,index:number) {
    const childPath=[...path,index];setError('');
    if(item.url){void backend.openUrl(item.url).catch(e=>setError(errorMessage(e)));return;}
    if(['image','video','audio','file'].includes(item.kind))setSelected({...row,child_path:childPath,record:{...row.record,kind:item.kind as 'image'|'video'|'audio'|'file',title:item.title||itemLabel(item.kind),text:item.text||'',details:{attachments:item.attachments,duration:item.duration}}});
    else void backend.openOriginal(row.id,childPath).catch(e=>setError(errorMessage(e)));
  }
  return <span className="forward-items">{items.map((item,index)=><span className="forward-item" key={index}>
    <small>{item.sender||'发送者未提供'}{expanded && item.time?` · ${item.time}`:''}</small>
    <MessageText text={item.text||item.title||itemLabel(item.kind)}/>
    {expanded && item.kind!=='text' && (item.url || item.attachments?.length) ? <button className="text-button" onClick={()=>open(item,index)}>{item.url?'打开链接':`查看${itemLabel(item.kind)}`}</button> : expanded && item.kind!=='text' && !item.items?.length ? <small>本条转发未提供可查看的本机原件</small>:null}
    {item.items && expanded && <ForwardItems row={row} path={[...path,index]} items={item.items} expanded/>}
  </span>)}{error && <small role="alert">{error}</small>}{selected && (selected.record.kind==='file'?<DocumentViewer row={selected} onClose={()=>setSelected(null)}/>:selected.record.kind==='image'?<RecordImageViewer row={selected} onClose={()=>setSelected(null)}/>:<PlaybackViewer row={selected} onClose={()=>setSelected(null)}/>)}</span>;
}
