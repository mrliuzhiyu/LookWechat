import {expect,it} from 'vitest';
import {applyAiEvent,emptyAiResult} from './ai';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement} from 'react';
import {AiAnswer} from '../components/AiPage';
it('merges sources by identity and accumulates streamed output',()=>{
  const source={id:'authored-id',conversation_name:'人工测试',sender:'测试',occurred_at:'',text:'人工内容'};
  let state=applyAiEvent(emptyAiResult(),{type:'sources',citations:[source]});
  state=applyAiEvent(state,{type:'sources',citations:[source]});
  state=applyAiEvent(state,{type:'delta',text:'第一段'});state=applyAiEvent(state,{type:'delta',text:'第二段'});
  expect(state.citations).toHaveLength(1);expect(state.text).toBe('第一段第二段');
});
it('keeps structured tool results across streaming updates and replaces repeated event IDs',()=>{
  const block={id:'authored-block',action:'search',title:'检索结果',data:{records:[],total:0}};
  let result=applyAiEvent(emptyAiResult(),{type:'result',block});
  result=applyAiEvent(result,{type:'result',block:{...block,data:{records:[],total:3,has_more:true}}});
  result=applyAiEvent(result,{type:'delta',text:'人工回答'});
  expect(result.blocks).toHaveLength(1);
  expect(result.blocks?.[0].data.total).toBe(3);
  expect(result.text).toBe('人工回答');
});
it('renders only verified citations and never loads model-supplied remote images or HTML',()=>{
  const html=renderToStaticMarkup(createElement(AiAnswer,{text:'[[record:fake]] ![remote](https://example.com/tracker) <script>alert(1)</script> [link](https://example.com/?secret=x)',citations:[],onCitation:()=>{}}));
  expect(html).toContain('来源未核实');expect(html).not.toContain('<img');expect(html).not.toContain('<script');expect(html).not.toContain('href=');
});
it('recognizes a provider bare-ID citation only when its source was actually returned',()=>{
  const id='a'.repeat(64);const fake='b'.repeat(64);
  const html=renderToStaticMarkup(createElement(AiAnswer,{text:`[[${id}]] [[record:${id}]] [[${fake}]]`,citations:[{id,conversation_name:'人工来源',sender:'人工本人',occurred_at:'',text:'人工证据'}],onCitation:()=>{}}));
  expect(html.match(/class="ai-citation"/g)).toHaveLength(2);expect(html).toContain('来源未核实');expect(html).not.toContain(fake);
});
