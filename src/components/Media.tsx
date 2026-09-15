import { useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Building2, ChevronLeft, ChevronRight, Image as ImageIcon, UserRound, UsersRound, X } from 'lucide-react';
import { kindNames, type Asset, type ContentRecord } from '../domain/types';
import { backend, desktop } from '../services/backend';
import { errorMessage } from '../stores/library';
import {ReadWait,SourceHelp} from './SourceHelp';

export function isPicture(row:ContentRecord) { return row.record.kind==='image' || row.record.details?.message_type==='sticker'; }

interface ImageNavigation {position:number;total:number;busy:boolean;error:string;onPrevious:()=>void;onNext:()=>void;onContext:()=>void}
export function RecordImageViewer({row,onClose,navigation}:{row:ContentRecord;onClose:()=>void;navigation?:ImageNavigation}) {
  const cached=bestVisual(row);
  const [asset,setAsset]=useState<Asset | null>(null);
  const [status,setStatus]=useState('正在读取图片…');
  const [attempt,setAttempt]=useState(0);const [loading,setLoading]=useState(false);
  const shown=attempt===0 && cached?.preview_path ? cached : asset;
  useEffect(()=>{
    setAsset(null);setLoading(false);setStatus('正在读取图片…');
    if(attempt===0 && cached?.preview_path)return;
    let alive=true;
    const timer=setTimeout(()=>{
      if(row.record.details?.attachments?.length || row.record.details?.message_type==='sticker'){
        setLoading(true);
        void backend.prepareAsset(row.id,row.child_path,attempt>0).then(value=>{if(alive){setAsset(value);if(!value.preview_path)setStatus('本机图片暂不可查看');}}).catch(error=>{if(alive)setStatus(errorMessage(error));}).finally(()=>{if(alive)setLoading(false);});
      }else setStatus('本机未找到图片原件，请先在电脑微信中打开或下载');
    },0);
    return ()=>{alive=false;clearTimeout(timer);};
  },[row.id,JSON.stringify(row.child_path),cached?.preview_path,attempt]);
  const caption=shown ? `${shown.width && shown.height ? `${shown.width} × ${shown.height} · ` : ''}${shown.thumbnail ? '仅缩略图' : shown.first_frame ? '仅首帧，完整动态未核验' : shown.animated ? '动态图' : '图片'}` : '';
  return <Lightbox path={shown?.preview_path} title={row.record.title || '微信图片'} caption={caption} status={status} onRetry={()=>setAttempt(n=>n+1)} loading={loading} onClose={onClose} navigation={navigation} source={row.record.conversation_name} chat={(row.record.details?.origin ?? 'chat')==='chat'}/>;
}

export const categoryNames: Record<string,string> = { private:'私聊',group:'群聊',official:'公众号',system:'系统会话',unknown:'未分类' };
export function bestVisual(row: ContentRecord) {
  return row.record.details?.visuals?.filter(v => v.status === 'ready').sort((a,b) => Number(!!a.thumbnail)-Number(!!b.thumbnail) || (b.width ?? 0)*(b.height ?? 0)-(a.width ?? 0)*(a.height ?? 0))[0];
}
export function mediaSrc(path: string) { return /^data:(image|video|audio)\//.test(path) || (!desktop && path.startsWith('/')) ? path : convertFileSrc(path); }
export function messageKind(row: ContentRecord): string {
  if (row.record.details?.message_type === 'sticker') return '表情';
  try {
    const value=BigInt(String(row.record.details?.raw?.local_type ?? 0));
    const base=Number(value & 0xffffffffn),sub=Number(value >> 32n);
    if (base===47)return '表情';if(base===10000)return '系统消息';if(base===48)return '位置';if(base===42)return '名片';
    if(base===49) return ({19:'合并聊天',2000:'转账',2001:'红包',33:'小程序',36:'小程序',51:'视频号',62:'视频号',57:'引用消息'} as Record<number,string>)[sub] ?? kindNames[row.record.kind];
  } catch { /* Preserve the record's declared type for unsupported source metadata. */ }
  return kindNames[row.record.kind];
}

export function Avatar({ path, name, category }: { path?: string | null; name: string; category?: string }) {
  const [failed,setFailed]=useState(false);
  useEffect(() => setFailed(false),[path]);
  const Icon=category==='group' ? UsersRound : category==='official' ? Building2 : UserRound;
  return <span className="avatar" title={path && !failed ? name : `${name} · 本机未缓存头像`}>
    {path && !failed ? <img src={mediaSrc(path)} alt={`${name}的头像`} loading="lazy" onError={() => setFailed(true)}/> : <Icon size={20} strokeWidth={1.5} aria-label="头像未缓存"/>}
  </span>;
}

export function ImageThumb({ row }: { row: ContentRecord }) {
  const visual=bestVisual(row);const [failed,setFailed]=useState(false);
  const unavailable=failed || row.record.details?.visuals?.some(v => v.status==='unavailable');
  const sticker=row.record.details?.message_type==='sticker';
  const path=sticker ? visual?.preview_path ?? visual?.thumb_path : visual?.thumb_path;
  useEffect(() => setFailed(false),[path]);
  return <span className="image-thumb">{path && !failed ? <img src={mediaSrc(path)} alt={sticker ? '聊天表情' : '图片缩略图'} loading="lazy" onError={() => setFailed(true)}/> : <><ImageIcon size={24} strokeWidth={1.5}/><span>{unavailable ? '暂不可读' : (row.record.details?.attachments?.length || row.record.details?.sticker_md5) ? '正在恢复' : '原件缺失'}</span></>}
    {visual?.thumbnail && <small>缩略图</small>}
  </span>;
}

export function Lightbox({ path, title, caption, status, onClose,navigation,source,chat,onRetry,loading }: { path?:string; title:string; caption:string; status?:string; onClose:() => void;navigation?:ImageNavigation;source?:string;chat?:boolean;onRetry?:()=>void;loading?:boolean }) {
  const dialog=useRef<HTMLDialogElement>(null);const [zoom,setZoom]=useState(false);
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[path]);
  useEffect(() => { const previous=document.activeElement as HTMLElement | null;dialog.current?.showModal();return () => previous?.focus(); },[]);
  return <dialog ref={dialog} className={`lightbox ${zoom ? 'actual-size' : ''}`} aria-label="图片查看器" onKeyDown={e=>{if(navigation && !navigation.busy){if(e.key==='ArrowLeft'){e.preventDefault();navigation.onPrevious();}if(e.key==='ArrowRight'){e.preventDefault();navigation.onNext();}}}} onCancel={e => { e.preventDefault();onClose(); }}>
    <header><span>{title}</span><button className="text-button" disabled={!path || failed} onClick={() => setZoom(!zoom)}>{zoom ? '适应窗口' : '实际尺寸'}</button><button className="icon-button" aria-label="关闭图片" onClick={onClose}><X/></button></header>
    <div className="lightbox-canvas">{path && !failed ? <img src={mediaSrc(path)} alt={title} onError={()=>setFailed(true)}/> : <div>{loading?<ReadWait label={status || '正在读取图片…'}/>:<><p role="status">{failed ? '图片读取失败，本机缓存可能已失效' : status || '图片暂不可查看'}</p>{onRetry && <button className="text-button" onClick={onRetry}>重新读取图片</button>}<SourceHelp/></>}</div>}</div><footer>{navigation && <div className="image-navigation"><button className="icon-button" aria-label="上一张图片" disabled={navigation.busy || navigation.position<=1} onClick={navigation.onPrevious}><ChevronLeft/></button><span aria-live="polite">{navigation.busy ? '正在读取…' : `${navigation.position} / ${navigation.total}`}</span><button className="icon-button" aria-label="下一张图片" disabled={navigation.busy || navigation.position>=navigation.total} onClick={navigation.onNext}><ChevronRight/></button></div>}<span>{caption}{source ? ` · ${source}` : ''}</span>{navigation && chat && <button className="text-button" onClick={navigation.onContext}>查看原聊天</button>}{navigation?.error && <p role="alert">{navigation.error}</p>}</footer>
  </dialog>;
}
