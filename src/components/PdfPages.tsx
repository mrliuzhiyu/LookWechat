import {useEffect,useMemo,useRef,useState} from 'react';
import {getDocument,GlobalWorkerOptions,TextLayer,type PDFDocumentProxy,type PDFDocumentLoadingTask,type RenderTask} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {ReadWait} from './SourceHelp';
import {findTextMatches,type TextMatch} from './pdfSearch';

GlobalWorkerOptions.workerSrc=workerUrl;
type Match=TextMatch & {page:number};
export default function PdfPages({data}:{data:string}) {
  const [pdf,setPdf]=useState<PDFDocumentProxy|null>(null);const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;let task:PDFDocumentLoadingTask|undefined;setPdf(null);setError('');
    void Promise.resolve().then(async()=>{
      if(!active)return;
      task=getDocument({data:Uint8Array.from(atob(data),c=>c.charCodeAt(0)),verbosity:0,
        cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/'});
      const value=await task.promise;if(active)setPdf(value);
    }).catch(e=>{if(active)setError(e?.name==='PasswordException'?'此 PDF 需要密码，请使用系统阅读器打开。':'PDF 无法预览，可能已损坏或格式不受支持。可尝试打开本地原件。');});
    return ()=>{active=false;void task?.destroy().catch(()=>{});};
  },[data]);
  return error?<p role="alert">{error}</p>:pdf?<PdfReader key={pdf.fingerprints[0]} pdf={pdf}/>:<ReadWait label="正在解析 PDF…"/>;
}

function PdfReader({pdf}:{pdf:PDFDocumentProxy}) {
  const root=useRef<HTMLDivElement>(null);const cache=useRef(new Map<number,string>());
  const [query,setQuery]=useState('');const [matches,setMatches]=useState<Match[]>([]);const [current,setCurrent]=useState(0);
  const [busy,setBusy]=useState(false);const [scanned,setScanned]=useState(0);const [failedPages,setFailedPages]=useState(0);const [capped,setCapped]=useState(false);
  const [completedQuery,setCompletedQuery]=useState('');const needle=query.trim();
  useEffect(()=>{
    let active=true;setMatches([]);setCurrent(0);setScanned(0);setFailedPages(0);setCapped(false);setBusy(!!needle);
    if(!needle){setCompletedQuery('');return;}
    const timer=setTimeout(()=>void (async()=>{
      const found:Match[]=[];let failures=0;
      for(let number=1;number<=pdf.numPages;number++){
        if(!active)return;
        try{
          let text=cache.current.get(number);
          if(text===undefined){const page=await pdf.getPage(number);const content=await page.getTextContent();text=content.items.map(item=>'str' in item?item.str:'').join('');if(!active)return;cache.current.set(number,text);}
          found.push(...findTextMatches(text,needle,10000-found.length).map(match=>({...match,page:number})));
        }catch{if(!active)return;failures++;}
        if(!active)return;setScanned(number);
        if(found.length>=10000){setCapped(true);break;}
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(active){setMatches(found);setFailedPages(failures);setBusy(false);setCompletedQuery(needle);}
    })(),250);
    return ()=>{active=false;clearTimeout(timer);};
  },[pdf,needle]);
  const ready=!busy && completedQuery===needle;
  const selected=ready?matches[current]:undefined;
  const byPage=useMemo(()=>{const value=new Map<number,Match[]>();for(const match of matches){const list=value.get(match.page)||[];list.push(match);value.set(match.page,list);}return value;},[matches]);
  useEffect(()=>{if(selected)root.current?.querySelector(`[data-pdf-page="${selected.page}"]`)?.scrollIntoView({block:'start'});},[selected]);
  const move=(direction:number)=>{if(ready && matches.length)setCurrent(index=>(index+direction+matches.length)%matches.length);};
  return <div ref={root} className="pdf-reader">
    <div className="pdf-toolbar"><label>文内搜索<input type="search" value={query} maxLength={200} placeholder="查找 PDF 文字" onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();move(e.shiftKey?-1:1);}}}/></label>
      <button className="text-button" disabled={!ready||!matches.length} onClick={()=>move(-1)}>上一个结果</button><button className="text-button" disabled={!ready||!matches.length} onClick={()=>move(1)}>下一个结果</button>
      <span role="status">{needle?busy||!ready?`正在搜索 · ${scanned} / ${pdf.numPages} 页`:matches.length?`${current+1} / ${matches.length} 处${capped?'（仅显示前 10000 处）':''}`:'未找到匹配文字':''}</span>
    </div>
    <p className="source-note">PDF · 共 {pdf.numPages} 页 · 向下滚动阅读 · 可选择并复制文字</p>
    {needle && ready && !matches.length && <p className="source-note">扫描图片中的文字无法直接搜索，需要先进行 OCR 识别。</p>}
    {failedPages>0 && <p role="alert">有 {failedPages} 页无法提取文字，搜索结果可能不完整。</p>}
    {Array.from({length:pdf.numPages},(_,index)=><PdfPage key={index} pdf={pdf} number={index+1} matches={ready?byPage.get(index+1):undefined} selected={selected?.page===index+1?selected:undefined}/>)}
  </div>;
}

function PdfPage({pdf,number,matches,selected}:{pdf:PDFDocumentProxy;number:number;matches?:Match[];selected?:Match}) {
  const container=useRef<HTMLDivElement>(null);const canvas=useRef<HTMLCanvasElement>(null);const textContainer=useRef<HTMLDivElement>(null);const layer=useRef<TextLayer|null>(null);
  const pendingScroll=useRef(false);
  const [visible,setVisible]=useState(false);const [width,setWidth]=useState(600);const [error,setError]=useState('');const [textError,setTextError]=useState(false);const [version,setVersion]=useState(0);
  useEffect(()=>{
    const node=container.current!;
    const observer=new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting),{rootMargin:'600px'});observer.observe(node);
    const resize=new ResizeObserver(()=>setWidth(Math.max(100,Math.floor(node.clientWidth))));resize.observe(node);
    return ()=>{observer.disconnect();resize.disconnect();};
  },[]);
  useEffect(()=>{
    if(!visible)return;
    let active=true;let render:RenderTask|undefined;let textLayer:TextLayer|undefined;const target=canvas.current!;const textNode=textContainer.current!;
    setError('');setTextError(false);
    void pdf.getPage(number).then(async page=>{
      if(!active)return;const base=page.getViewport({scale:1});const viewport=page.getViewport({scale:width/base.width});
      const ratio=Math.min(window.devicePixelRatio||1,2);target.width=Math.floor(viewport.width*ratio);target.height=Math.floor(viewport.height*ratio);
      target.style.width='100%';container.current!.style.aspectRatio=`${base.width}/${base.height}`;
      textNode.style.setProperty('--total-scale-factor',String(viewport.scale));
      render=page.render({canvas:target,viewport,transform:[ratio,0,0,ratio,0,0]});await render.promise;
      if(!active)return;
      try{
        textLayer=new TextLayer({textContentSource:page.streamTextContent(),container:textNode,viewport});layer.current=textLayer;await textLayer.render();
        if(active)setVersion(value=>value+1);
      }catch{if(active)setTextError(true);}
    }).catch(e=>{if(active && e?.name!=='RenderingCancelledException')setError('此页无法显示，可打开原件查看。');});
    return ()=>{active=false;render?.cancel();textLayer?.cancel();layer.current=null;textNode.replaceChildren();target.width=0;target.height=0;};
  },[pdf,number,visible,width]);
  useEffect(()=>{pendingScroll.current=!!selected;},[selected]);
  useEffect(()=>{
    const currentLayer=layer.current;if(!currentLayer)return;let offset=0;let activeMark:HTMLElement|undefined;
    currentLayer.textDivs.forEach((div,index)=>{
      const text=currentLayer.textContentItemsStr[index];div.replaceChildren();let cursor=0;
      for(const match of matches||[]){
        const start=Math.max(0,match.start-offset),end=Math.min(text.length,match.end-offset);if(end<=start)continue;
        div.append(document.createTextNode(text.slice(cursor,start)));const mark=document.createElement('mark');mark.textContent=text.slice(start,end);
        if(selected?.start===match.start){mark.className='selected';activeMark??=mark;}
        div.append(mark);cursor=end;
      }
      div.append(document.createTextNode(text.slice(cursor)));offset+=text.length;
    });
    if(activeMark && pendingScroll.current){activeMark.scrollIntoView({block:'center'});pendingScroll.current=false;}
  },[matches,selected,version]);
  return <div ref={container} className="pdf-page" data-pdf-page={number} aria-label={`PDF 第 ${number} 页`}>
    <span className="pdf-page-number">{number}</span><canvas ref={canvas} role="img" aria-label={`第 ${number} 页文档内容`}/><div ref={textContainer} className="pdf-text-layer"/>
    {error && <p role="alert">{error}</p>}{textError && <p className="source-note">此页文字层不可用，仍可查看页面图像。</p>}
  </div>;
}
