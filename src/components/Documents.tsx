import {lazy, Suspense, useEffect, useRef, useState} from 'react';
import {backend} from '../services/backend';
import {errorMessage} from '../stores/library';
import type {ContentRecord} from '../domain/types';
import {ReadWait,SourceHelp} from './SourceHelp';

const PdfPages=lazy(()=>import('./PdfPages'));
const reads=new Map<string,Promise<{data:string;extension:string}>>();
function readDocument(row:ContentRecord) {
  const key=JSON.stringify([row.id,row.child_path]);
  let request=reads.get(key);
  if(!request){request=backend.readDocument(row.id,row.child_path).finally(()=>reads.delete(key));reads.set(key,request);}
  return request;
}
export function DocumentViewer({row,onClose}:{row:ContentRecord;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);const [error,setError]=useState('');
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} className="document-dialog" aria-label="文档阅读器" onCancel={e=>{e.preventDefault();onClose();}}>
    <header><strong>{row.record.title}</strong><button className="text-button" onClick={onClose}>关闭文档</button></header>
    <DocumentPreview row={row}/>
    {error && <p role="alert">{error}</p>}
    <footer><button className="text-button" onClick={()=>void backend.openOriginal(row.id,row.child_path).catch(e=>setError(errorMessage(e)))}>打开本地附件</button><button className="text-button" onClick={()=>void backend.revealOriginal(row.id,row.child_path).catch(e=>setError(errorMessage(e)))}>在文件夹中显示</button></footer>
  </dialog>;
}
export function DocumentPreview({row}:{row:ContentRecord}) {
  const [data,setData]=useState<{data:string;extension:string}|null>(null);
  const [error,setError]=useState('');const [attempt,setAttempt]=useState(0);
  const name=row.record.details?.attachments?.[0]?.name || row.record.title;
  const extension=name.split('.').pop()?.toLowerCase();
  const supported=['pdf','txt','md'].includes(extension||'');
  const available=!!row.record.details?.attachments?.length;
  useEffect(()=>{
    let active=true;setData(null);setError('');
    if(supported && available)void readDocument(row).then(value=>{if(active)setData(value);}).catch(e=>{if(active)setError(errorMessage(e));});
    return ()=>{active=false;};
  },[row.id,JSON.stringify(row.child_path),supported,available,attempt]);
  if(!available)return <><p className="source-note">本机尚未关联到文档原件。请先在电脑微信中打开或下载该文件，LookWechat 会在后续自动扫描时尝试关联；已失效的文件需要发送者重新提供。</p><SourceHelp/></>;
  if(!supported)return <p className="source-note">此格式使用电脑上的 Word、Excel、WPS 等关联程序打开，暂不支持应用内预览。</p>;
  return <section className="document-preview" aria-label="文档预览">
    {error?<><p role="alert">{error} <button className="text-button" onClick={()=>setAttempt(x=>x+1)}>重试预览</button></p><SourceHelp/></>:data?data.extension==='pdf'?<Suspense fallback={<ReadWait label="正在准备 PDF 阅读器…"/>}><PdfPages data={data.data}/></Suspense>:<pre>{decodeText(data.data)}</pre>:<ReadWait key={attempt} label="正在读取本地文档…"/>}
  </section>;
}
function decodeText(data:string) {
  const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
  if(bytes[0]===0xff && bytes[1]===0xfe)return new TextDecoder('utf-16le').decode(bytes);
  if(bytes[0]===0xfe && bytes[1]===0xff)return new TextDecoder('utf-16be').decode(bytes);
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return new TextDecoder('gb18030').decode(bytes);}
}
