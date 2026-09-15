import {useEffect,useState} from 'react';

export function ReadWait({label}:{label:string}) {
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{const start=Date.now();const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),1000);return ()=>clearInterval(timer);},[]);
  return <div className="source-note"><p role="status">{label}</p>{seconds>=5 && <p>已等待 {seconds} 秒。首次读取需要确认微信账号并准备内容，期间可以关闭此窗口继续浏览。</p>}</div>;
}

export function SourceHelp() {
  return <details className="source-help"><summary>原件缺失怎么办</summary><ol>
    <li>在电脑微信中找到这条消息，打开或下载附件；图片可尝试查看原图。</li>
    <li>下载完成后回到这里重新读取。尚未关联的附件需等待后台自动扫描，再重新打开这条记录。</li>
    <li>微信也提示文件已过期时，需要发送者重新提供；仅有消息记录无法补回原件。</li>
  </ol></details>;
}
