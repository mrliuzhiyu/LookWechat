import {memo,useEffect,useState} from 'react';
import {ArrowUpRight,Copy,Download,RotateCcw} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {type AiTurn,type AiSelection,type AiScope,type Citation,emptyAiScope} from '../domain/ai';
import {AiResults} from './AiResults';
import {mergeDailyBlocks} from '../domain/aiDaily';
import {mergeDocumentSearchBlocks} from '../domain/aiDocumentSearch';

export const AiAnswer=memo(function AiAnswer({text,citations,onCitation}:{text:string;citations:Citation[];onCitation:(id:string)=>void}){
  const source=new Map(citations.map(c=>[c.id,c]));
  // Some providers omit the prefix. Only known, host-returned IDs become clickable.
  const markdown=text.replace(/\[\[(?:record:([a-zA-Z0-9_-]+)|([a-fA-F0-9]{64}))\]\]/g,(_,prefixed:string,bare:string)=>{const id=prefixed||bare;return source.has(id)?`[来源](#record-${id})`:'[来源未核实]';});
  return <div className="ai-answer"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={{img:()=>null,
    a:({href,children})=>{const id=href?.startsWith('#record-')?href.slice(8):'';return source.has(id)?<button className="ai-citation" title={source.get(id)?.conversation_name} onClick={()=>onCitation(id)}>{children}<ArrowUpRight size={12}/></button>:<span>{children}</span>;},
  }}>{markdown}</Markdown></div>;
});
function Waiting({started,lastActivity,step}:{started:number;lastActivity:number;step:string}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
  const seconds=Math.max(0,Math.floor((now-started)/1000));const stalled=now-lastActivity>=60000;
  return <div className="ai-wait"><span role="status">{step||'正在等待模型响应…'}{seconds>=5?` · 已等待 ${seconds} 秒`:''}</span>{stalled && <p role="status">已超过一分钟没有新输出，连接可能停滞。可以继续等待，或停止后重试；已有结果会保留。</p>}</div>;
}
export const AiTurnView=memo(function AiTurnView({turn,running,started,lastActivity,activity,onCitation,onAsk,onSave,onCopy}:{turn:AiTurn;running:boolean;started:number;lastActivity:number;activity?:string;onCitation:(id:string)=>void;onAsk:(text:string,selection?:AiSelection,scope?:AiScope)=>void;onSave:(run:string,artifact:string)=>void;onCopy:(text:string)=>void}){
  const result=turn.result;const scope=result.scope??emptyAiScope();
  return <section className="ai-turn"><div className="ai-question">{turn.prompt}</div>
    {(scope.conversation_id||scope.date_from||scope.date_until) && <p className="ai-turn-scope">检索范围：{scope.conversation_id?'所选会话':'全部会话'}{scope.date_from?` · 从 ${new Date(scope.date_from).toLocaleDateString()}`:''}{scope.date_until?` · 至 ${new Date(Date.parse(scope.date_until)-1).toLocaleDateString()}`:''}</p>}
    {!!result.steps.length && <details className="ai-steps"><summary>{result.state==='running'?result.steps.at(-1):`处理过程 · ${result.steps.length} 条记录`}</summary><ol>{result.steps.map((step,i)=><li key={i}>{step}</li>)}</ol></details>}
    <AiAnswer text={result.text} citations={result.citations} onCitation={onCitation}/>
    {mergeDocumentSearchBlocks(mergeDailyBlocks(result.blocks??[])).map(block=><AiResults key={block.data.search_key??block.data.snapshot_id??block.id} block={block} runId={turn.id} onSource={onCitation} onAsk={(text,selection)=>onAsk(text,selection,scope)} disabled={running}/>)}
    {result.state==='running' && <Waiting started={started} lastActivity={lastActivity} step={activity||result.steps.at(-1)||''}/>}
    {result.error && <p className="ai-error" role="alert">{result.error}</p>}
    {['cancelled','interrupted'].includes(result.state) && !result.error && <p className="ai-note">{result.state==='cancelled'?'任务已停止':'上次任务已中断'} · 已有结果保留</p>}
    {!!result.citations.length && <details className="ai-sources"><summary>检索来源 · {result.citations.length} 条</summary>{result.citations.map(c=><button key={c.id} onClick={()=>onCitation(c.id)}><strong>{c.conversation_name} · {c.sender}</strong><time>{c.occurred_at?new Date(c.occurred_at).toLocaleString():'时间未识别'}</time><span>{c.text}</span></button>)}</details>}
    {result.artifacts.map(a=><div className="ai-artifact" key={a.id}><span>{a.title}<small>Markdown 文件</small></span><button disabled={result.state==='running'} onClick={()=>onSave(turn.id,a.id)}><Download size={16}/>保存文件</button><details><summary>预览内容</summary><AiAnswer text={a.content} citations={result.citations} onCitation={onCitation}/></details></div>)}
    {result.state==='completed' && <p className="ai-usage">已完成{result.input_tokens+result.output_tokens>0?` · 输入 ${result.input_tokens.toLocaleString()} / 输出 ${result.output_tokens.toLocaleString()} tokens`:''}</p>}
    {result.state!=='running' && <div className="ai-turn-actions">{result.text && <button onClick={()=>onCopy(result.text)}><Copy size={13}/>复制回答</button>}<button disabled={running} onClick={()=>onAsk(turn.prompt,result.selection??undefined,scope)}><RotateCcw size={13}/>{result.state==='failed'?'编辑后重试':'再次提问'}</button></div>}
  </section>;
});
