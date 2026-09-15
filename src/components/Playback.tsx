import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Play, Volume2, X } from 'lucide-react';
import type { Asset, ContentRecord } from '../domain/types';
import { backend, desktop } from '../services/backend';
import { bestVisual, mediaSrc } from './Media';
import { errorMessage } from '../stores/library';
import {ReadWait,SourceHelp} from './SourceHelp';

export const playable=(row:ContentRecord)=>['video','audio'].includes(row.record.kind);
export function durationLabel(value?:number) { if(!value || !Number.isFinite(value))return '';const seconds=Math.round(value);return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`; }
export function MediaTile({row}:{row:ContentRecord}) {
  const picture=bestVisual(row);const audio=row.record.kind==='audio';
  return <span className={`media-tile ${audio?'voice-tile':''}`}>
    {!audio && picture?.thumb_path && <img src={mediaSrc(picture.thumb_path)} alt="视频封面" loading="lazy"/>}
    <span>{audio?<Volume2 size={20} strokeWidth={1.5}/>:<Play size={24} strokeWidth={1.5}/>}<span>{audio?'播放语音':'播放视频'}</span><small>{durationLabel(row.record.details?.duration)}</small></span>
  </span>;
}

export function PlaybackViewer({row,onClose}:{row:ContentRecord;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);const media=useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [asset,setAsset]=useState<Asset|null>(null);const [status,setStatus]=useState('正在读取本机媒体…');
  const [failed,setFailed]=useState(false);const [attempt,setAttempt]=useState(0);
  const audio=row.record.kind==='audio';
  useEffect(()=>{const element=media.current;return ()=>{element?.pause();element?.removeAttribute('src');element?.load();};},[asset,failed]);
  useEffect(()=>{const previous=document.activeElement as HTMLElement|null;dialog.current?.showModal();return ()=>{media.current?.pause();previous?.focus({preventScroll:true});};},[]);
  useEffect(()=>{
    const token=crypto.randomUUID();let alive=true;let stop:(()=>void)|undefined;
    setAsset(null);setFailed(false);setStatus('正在读取本机媒体…');
    // Start after React's effect replay; an abandoned mount must not create a decoder.
    const timer=setTimeout(()=>{
      if(desktop)void listen<{token:string;message:string}>('media-progress',e=>{if(alive && e.payload.token===token)setStatus(e.payload.message);}).then(fn=>{if(alive)stop=fn;else fn();});
      void backend.prepareMedia(row.id,token,row.child_path,attempt>0).then(value=>{if(alive)setAsset(value);}).catch(error=>{if(alive){setFailed(true);setStatus(errorMessage(error));}});
    },0);
    return ()=>{alive=false;clearTimeout(timer);stop?.();void backend.cancelMedia(token);};
  },[row.id,JSON.stringify(row.child_path),attempt]);
  const error=()=>{setFailed(true);setStatus('播放失败，缓存或编码可能不可用。可以重试或打开本地原件。');};
  return <dialog ref={dialog} className="lightbox playback-viewer" aria-label={audio?'语音播放器':'视频播放器'} onCancel={e=>{e.preventDefault();onClose();}}>
    <header><span>{audio?'语音':'视频'} · {row.record.conversation_name}</span><button className="icon-button" aria-label="关闭播放器" onClick={onClose}><X/></button></header>
    <div className="playback-canvas">{asset && !failed ? audio
      ? <audio ref={media} src={mediaSrc(asset.path)} controls autoPlay preload="metadata" onError={error}/>
      : <video ref={media} src={mediaSrc(asset.path)} poster={asset.preview_path?mediaSrc(asset.preview_path):undefined} controls autoPlay playsInline preload="metadata" onError={error}/>
      : <div>{failed?<><p role="status">{status}</p><button className="text-button" onClick={()=>setAttempt(x=>x+1)}>重试</button><SourceHelp/></>:<ReadWait key={attempt} label={status}/>}</div>}</div>
    <footer><span>{asset?`${durationLabel(asset.duration)}${asset.transcoded?' · 兼容播放副本':''}${!audio && asset.has_audio===false?' · 原视频无音轨':''}`:'首次读取完成后可离线播放'}</span>
      {!audio && <button className="text-button" onClick={()=>void backend.openOriginal(row.id,row.child_path).catch(e=>{setStatus(errorMessage(e));setFailed(true);})}>打开本地原件</button>}
    </footer>
  </dialog>;
}
