import {test,expect} from '@playwright/test';
test.setTimeout(120000);

test('cross-file body search keeps snippets, failed reads and continuation inside chat',async({page})=>{
  await page.addInitScript(()=>{
    const w=window as unknown as Record<string,unknown>;w.isTauri=true;w.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    const record={id:'authored-search-file',conversation_name:'人工资料群',sender:'人工成员',text:'附件分享',title:'资料-01.txt',occurred_at:'2026-09-16T08:00:00Z'};
    const data={search_key:'authored-body-search',query:'预算',total_candidates:3,documents:[{record,status:'matched',pages:[{page:2,start:12,end:22,text:'人工预算为七万元。'}],scanned_pages:[1,2],total_pages:5,empty_pages:[],has_more:true,start_page:1,start_offset:0}],search_coverage:{attempted_records:1,matched_records:1,unavailable_records:0,records_with_empty_pages:0},next_query:{action:'search_documents',text:'预算',record_id:record.id,page:3},scope:'当前账号的文件正文'};
    const blocks=[{id:'scan-first',action:'search_documents',title:'附件正文搜索',data},
      {id:'scan-second',action:'search_documents',title:'附件正文搜索',data:{...data,documents:[{record:{...record,id:'authored-missing',title:'资料-02.txt'},status:'unavailable',pages:[],scanned_pages:[],start_page:1,start_offset:0}],search_coverage:{...data.search_coverage,attempted_records:2,unavailable_records:1},next_query:{action:'search_documents',text:'预算',before_id:'authored-missing'}}}];
    const result={state:'completed',text:'找到预算片段，另一个文件未能读取。[[record:authored-search-file]]',citations:[record],blocks,artifacts:[],steps:[],error:null,input_tokens:10,output_tokens:8};
    w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(command:string,args:Record<string,unknown>)=>{
      if(command==='plugin:event|listen')return 1;if(command==='plugin:event|unlisten')return;
      if(command==='ai_settings')return {base_url:'https://example.com/v1',model:'authored',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:true};
      if(command==='ai_workspace')return 'authored-account';
      if(command==='auto_sync')return {state:'idle',message:'人工测试',inserted:0,scanned:0,unavailable:0,has_more:false};
      if(command==='ai_sessions')return [{id:'search-session',title:'人工附件搜索',updated_at:'2026-09-16T00:00:00Z'}];
      if(command==='ai_draft')return {text:'',scope:{conversation_id:'',date_from:'',date_until:''}};
      if(command==='ai_save_draft'||command==='ai_cancel')return;
      if(command==='ai_turns')return [{id:'search-run',prompt:'不知道文件名，帮我在正文找预算',result}];
      if(command==='ai_record')return {id:record.id,source:'wechat',account_id:'authored-account',stream_id:'authored',saved:false,record:{source_id:'1',conversation_id:'room',conversation_name:record.conversation_name,kind:'file',title:record.title,text:record.text,occurred_at:record.occurred_at,details:{origin:'chat',attachments:[{name:record.title}]}}};
      if(command==='read_document')return {extension:'txt',data:btoa('Authored original document')};
      if(command==='ai_run'){w.__BODY_SEARCH_REQUEST__=args;(args.events as {onmessage:(e:unknown)=>void}).onmessage({type:'started',session_id:'search-session'});return {...result,selection:args.selection};}
      throw new Error('Unexpected authored command '+command);
    }};
  });
  await page.goto('/?workspace=ai');await page.getByRole('button',{name:'对话历史',exact:true}).click();await page.locator('.ai-session-title').click();
  await expect(page.getByRole('region',{name:'附件正文搜索'})).toHaveCount(1);
  await expect(page.getByText('人工预算为七万元。',{exact:true})).toBeVisible();
  await expect(page.getByText('候选 3 条文件记录',{exact:true})).toBeVisible();
  await page.locator('.ai-file-match').last().locator('summary').click();
  await expect(page.getByText(/这不代表文件中没有关键词/)).toBeVisible();
  await page.screenshot({path:'artifacts/ui/ai-cross-document-search.png',fullPage:true});
  await page.getByRole('button',{name:'查看原文件与来源',exact:true}).first().click();await expect(page.getByText('Authored original document',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'关闭来源',exact:true}).click();await page.getByRole('button',{name:'继续搜索正文',exact:true}).click();
  await page.getByRole('button',{name:'发送任务',exact:true}).click();await expect(page.locator('.ai-turn')).toHaveCount(2);
  expect(await page.evaluate(()=>(window as unknown as Record<string,{selection:unknown}>).__BODY_SEARCH_REQUEST__.selection)).toEqual({run_id:'search-run',block_id:'scan-second'});
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/ui/ai-cross-document-search-mobile.png',fullPage:true});
});

test('daily review shows measured coverage, merged pages and in-chat evidence',async({page})=>{
  await page.addInitScript(()=>{
    const w=window as unknown as Record<string,unknown>;w.isTauri=true;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    const row={id:'authored-day-one',source:'wechat',account_id:'authored-account',stream_id:'authored',saved:false,record:{source_id:'1',conversation_id:'room',conversation_name:'人工测试群',kind:'text',title:'',text:'我计划明天整理客户反馈，现在还没开始。',occurred_at:'2026-09-15T08:00:00Z',details:{origin:'chat',sender:'人工本人',sender_id:'authored-account'}}};
    const preview={id:row.id,conversation_name:'人工测试群',sender:'人工本人',sender_role:'self',text:row.record.text,occurred_at:row.record.occurred_at};
    const coverage={total_records:9,read_records:1,unread_records:8,captured_records:9,snapshot_capped:false,self_records:1,other_records:0,unknown_sender_records:0,conversations_read:1,excerpt_records:1,uninterpreted_media_records:1,unknown_time_records:2,snapshot_at:'2026-09-15T10:00:00Z'};
    const data={records:[preview],snapshot_id:'authored-snapshot',total:9,date_from:'2026-09-15T00:00:00Z',date_until:'2026-09-16T00:00:00Z',coverage,next_query:{action:'review_day',snapshot_id:'authored-snapshot',offset:1},scope:'当前账号已导入聊天'};
    const blocks=[{id:'day-first',action:'review_day',title:'当天记录与覆盖范围',data},
      {id:'day-second',action:'review_day',title:'当天记录与覆盖范围',data:{...data,records:[{...preview,id:'authored-day-two',sender:'人工同事',sender_role:'other',text:'我已经发出测试报告。'}],coverage:{...coverage,read_records:2,unread_records:7,other_records:1},next_query:{...data.next_query,offset:2}}}];
    const result={state:'completed',text:'### 我的待办 / 计划\n客户反馈尚未开始，计划明天整理。[[record:authored-day-one]]\n\n本轮仅查看部分记录，尚不能代表全天工作。',citations:[preview],blocks,artifacts:[],steps:['正在核对当天记录与读取范围'],error:null,input_tokens:12,output_tokens:4};
    w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(command:string,args:Record<string,unknown>)=>{
      if(command==='plugin:event|listen')return 1;if(command==='plugin:event|unlisten')return;
      if(command==='ai_settings')return {base_url:'https://example.com/v1',model:'authored',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:true};
      if(command==='ai_workspace')return 'authored-account';
      if(command==='auto_sync')return {state:'idle',message:'人工测试',inserted:0,scanned:0,unavailable:0,has_more:false};
      if(command==='ai_sessions')return [{id:'day-session',title:'人工每日回顾',updated_at:'2026-09-15T00:00:00Z'}];
      if(command==='ai_draft')return {text:'',scope:{conversation_id:'',date_from:'',date_until:''}};
      if(command==='ai_save_draft'||command==='ai_cancel')return;
      if(command==='ai_turns')return [{id:'day-run',prompt:'今天干了啥',result}];
      if(command==='ai_record')return row;
      if(command==='ai_source_page')return {records:[row],total:1};
      if(command==='ai_run'){w.__DAY_REQUEST__=args;(args.events as {onmessage:(e:unknown)=>void}).onmessage({type:'started',session_id:'day-session'});return {...result,selection:args.selection,scope:args.scope};}
      throw new Error('Unexpected authored command '+command);
    }};
  });
  await page.goto('/?workspace=ai');
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.locator('.ai-session-title').click();
  await expect(page.getByText('当天记录与覆盖范围',{exact:true})).toHaveCount(1);
  await expect(page.getByText('本轮已读 2 / 9 条',{exact:true})).toBeVisible();
  await expect(page.getByText('仍有 7 条未读',{exact:true})).toBeVisible();
  await page.getByText('查看读取限制',{exact:true}).click();
  await expect(page.getByText(/另有 2 条记录时间未知/)).toBeVisible();
  await expect(page.locator('.ai-result-row')).toHaveCount(2);
  await page.screenshot({path:'artifacts/ui/ai-daily-review.png',fullPage:true});
  await page.locator('.ai-result-row').first().click();
  await expect(page.getByRole('complementary',{name:'对话内来源'})).toBeVisible();
  await expect(page.locator('.ai-source-text')).toContainText('现在还没开始');
  await page.getByRole('button',{name:'关闭来源',exact:true}).click();
  await page.getByRole('button',{name:'继续回顾',exact:true}).click();
  await page.getByRole('button',{name:'发送任务',exact:true}).click();
  await expect(page.locator('.ai-turn')).toHaveCount(2);
  expect(await page.evaluate(()=>(window as unknown as Record<string,{selection:unknown}>).__DAY_REQUEST__.selection)).toEqual({run_id:'day-run',block_id:'day-second'});
  await expect(page.getByRole('navigation',{name:'内容分类'})).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.ai-day-coverage').last()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/ui/ai-daily-review-mobile.png',fullPage:true});
});

test('document text stays in the AI conversation with page coverage and bound continuation',async({page})=>{
  await page.addInitScript(()=>{
    const w=window as unknown as Record<string,unknown>;w.isTauri=true;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    const row={id:'authored-file',source:'wechat',account_id:'authored-account',stream_id:'authored',saved:false,record:{source_id:'1',conversation_id:'room',conversation_name:'人工资料群',kind:'file',title:'authored.txt',text:'authored.txt',occurred_at:'2026-09-14T08:00:00Z',details:{origin:'chat',attachments:[{name:'authored.txt'}]}}};
    const block={id:'document-block',title:'文档正文',action:'read_document',data:{record_id:row.id,pages:[{page:1,start:0,end:12,text:'人工合同正文 <script> 不执行'}],total_pages:6,scanned_pages:[1,2,3,4],empty_pages:[2],has_more:true,next_query:{action:'read_document',record_id:row.id,page:5,offset:0,document_hash:'authored-hash'},scope:'仅本次扫描页面，未进行 OCR'}};
    const result={state:'completed',text:'人工文件重点。[[record:authored-file]]',citations:[{id:row.id,conversation_name:'人工资料群',sender:'',occurred_at:row.record.occurred_at,text:'人工文件'}],blocks:[block],artifacts:[],steps:['正在读取文档正文'],error:null,input_tokens:12,output_tokens:4};
    w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(command:string,args:Record<string,unknown>)=>{
      if(command==='plugin:event|listen')return 1;if(command==='plugin:event|unlisten')return;
      if(command==='ai_settings')return {base_url:'https://example.com/v1',model:'authored',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:true};
      if(command==='ai_workspace')return 'authored-account';
      if(command==='auto_sync')return {state:'idle',message:'人工测试',inserted:0,scanned:0,unavailable:0,has_more:false};
      if(command==='ai_sessions')return [{id:'document-session',title:'人工文档对话',updated_at:'2026-09-14T00:00:00Z'}];
      if(command==='ai_draft')return {text:'',scope:{conversation_id:'',date_from:'',date_until:''}};
      if(command==='ai_save_draft'||command==='ai_cancel')return;
      if(command==='ai_turns')return [{id:'document-run',prompt:'读人工文件',result}];
      if(command==='ai_record')return row;
      if(command==='read_document')return {extension:'txt',data:btoa('Authored document preview')};
      if(command==='ai_run'){w.__DOCUMENT_REQUEST__=args;(args.events as {onmessage:(e:unknown)=>void}).onmessage({type:'started',session_id:'document-session'});return {...result,selection:args.selection,scope:args.scope};}
      throw new Error('Unexpected authored command '+command);
    }};
  });
  await page.goto('/?workspace=ai');
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.locator('.ai-session-title').click();
  await expect(page.getByText('已扫描 1、2、3、4 / 共 6 页')).toBeVisible();
  await expect(page.getByText('人工合同正文 <script> 不执行',{exact:true})).toBeVisible();
  await expect(page.getByText(/第 2 页没有可提取文字/)).toBeVisible();
  await page.getByRole('button',{name:'继续读取正文',exact:true}).click();
  await expect(page.getByText('已关联所选查询')).toBeVisible();
  await page.getByRole('button',{name:'发送任务',exact:true}).click();
  await expect(page.locator('.ai-turn')).toHaveCount(2);
  expect(await page.evaluate(()=>(window as unknown as Record<string,{selection:unknown}>).__DOCUMENT_REQUEST__.selection)).toEqual({run_id:'document-run',block_id:'document-block'});
  await page.getByRole('button',{name:'查看原文件',exact:true}).last().click();
  await expect(page.getByText('Authored document preview',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'让 AI 读取文件正文',exact:true}).click();
  await page.getByRole('button',{name:'发送任务',exact:true}).click();
  await expect(page.locator('.ai-turn')).toHaveCount(3);
  expect(await page.evaluate(()=>(window as unknown as Record<string,{selection:unknown}>).__DOCUMENT_REQUEST__.selection)).toEqual({record_id:'authored-file',document:true});
  await page.screenshot({path:'artifacts/ui/ai-document-text.png',fullPage:true});
});

test('standalone assistant works without library navigation',async({page})=>{
  await page.goto('/?workspace=ai');
  await expect(page.getByRole('heading',{name:'今天干了啥'})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'内容分类'})).toHaveCount(0);
  await page.getByRole('button',{name:'所有能力',exact:true}).click();
  await page.locator('.ai-capabilities').getByRole('button',{name:'查看会话'}).click();
  await expect(page.getByRole('textbox',{name:'发送给 AI 的任务'})).toHaveValue(/列出最近的会话/);
  await page.locator('.ai-heading').getByRole('button',{name:'设置模型',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'模型设置'})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox',{name:'发送给 AI 的任务'}).fill('');
  await page.screenshot({path:'artifacts/ui/ai-standalone.png',fullPage:true});
});

test('AI tab and model settings are available without a library; preview never saves keys',async({page})=>{
  await page.goto('/',{waitUntil:'domcontentloaded',timeout:90000});await page.getByRole('button',{name:'AI',exact:true}).click();
  await expect(page.getByRole('region',{name:'AI 助手'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'今天干了啥'})).toBeVisible();
  await page.getByRole('button',{name:'所有能力',exact:true}).click();
  await expect(page.getByRole('region',{name:'所有 AI 能力'}).or(page.locator('.ai-capabilities'))).toBeVisible();
  await page.locator('.ai-capabilities').getByRole('button',{name:'微信收藏'}).click();
  await expect(page.getByRole('textbox',{name:'发送给 AI 的任务'})).toHaveValue('列出已导入的微信收藏，附上来源。');
  await page.getByRole('button',{name:'设置',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'模型设置'})).toBeVisible();
  await expect(page.getByRole('button',{name:'保存设置',exact:true})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({path:'artifacts/ui/ai-preview.png',fullPage:true});
});

test('desktop bridge: settings, streaming tools, history, citations, documents and cancellation',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    const w=window as unknown as Record<string,unknown>;
    w.isTauri=true;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    let cfg={base_url:'https://example.com/v1',model:'',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:false};
    const sessions:{id:string;title:string;updated_at:string;deleted_at?:string|null}[]=[];
    const drafts:Record<string,unknown>={};
    const turns:Record<string,unknown>[]=[];
    let stop:(()=>void)|null=null;
    const row={id:'authored-record',source:'wechat',account_id:'authored-account',stream_id:'authored',saved:false,record:{source_id:'1',conversation_id:'authored-room',conversation_name:'人工项目群',kind:'text',title:'测试报告',text:'周五完成测试报告',occurred_at:'2026-09-14T08:00:00Z',details:{origin:'chat',sender:'人工成员'}}};
    w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(command:string,args:Record<string,unknown>)=>{
      if(command==='plugin:event|listen')return 1;
      if(command==='plugin:event|unlisten')return;
      if(command==='get_stats')return {total:1,wechat:1,demo:0,saved:0};
      if(command==='list_conversations')return [];
      if(command==='query_records')return {records:[],total:0};
      if(command==='auto_sync')return {state:'idle',message:'人工桌面测试',inserted:0,scanned:0,unavailable:0,has_more:false};
      if(command==='ai_settings')return cfg;
      if(command==='ai_save_settings'){
        const input=args.input as typeof cfg & {api_key?:string};
        cfg={base_url:input.base_url,model:input.model,protocol:input.protocol,max_steps:input.max_steps,max_output_tokens:input.max_output_tokens,has_api_key:!!input.api_key||cfg.has_api_key};return cfg;
      }
      if(command==='ai_test_connection')return '连接正常 · 流式输出与工具调用已通过（人工测试）';
      if(command==='ai_workspace')return 'authored-account';
      if(command==='ai_draft')return drafts[String(args.sessionId)]??{text:'',scope:{conversation_id:'',date_from:'',date_until:''}};
      if(command==='ai_save_draft'){drafts[String(args.sessionId)]=args.draft;return;}
      if(command==='ai_sessions')return sessions.filter(s=>!!s.deleted_at===!!args.trash);
      if(command==='ai_rename_session'){sessions.find(s=>s.id===args.sessionId)!.title=String(args.title);return;}
      if(command==='ai_trash_session'){sessions.find(s=>s.id===args.sessionId)!.deleted_at=args.restore?null:new Date().toISOString();return;}
      if(command==='ai_turns')return turns;
      if(command==='ai_record'){if(w.__AI_SOURCE_FAIL__)throw new Error('人工测试：账号范围已变化');return row;}
      if(command==='ai_source_page')return {records:[row],total:1};
      if(command==='ai_export')return true;
      if(command==='ai_cancel'){stop?.();return;}
      if(command==='ai_run'){
        w.__AI_LAST_REQUEST__=args;
        const channel=args.events as {onmessage:(event:unknown)=>void};
        const session=String(args.sessionId||'authored-session');
        if(!sessions.length)sessions.push({id:session,title:String(args.prompt),updated_at:new Date().toISOString()});
        channel.onmessage({type:'started',session_id:session});
        channel.onmessage({type:'step',message:'正在检索本地记录'});
        const result={state:'completed',text:'周五完成报告。[[record:authored-record]]',citations:[{id:row.id,conversation_name:'人工项目群',sender:'人工成员',occurred_at:row.record.occurred_at,text:row.record.text}],blocks:[{id:'authored-block',action:'search',title:'检索结果',data:{records:[{id:row.id,conversation_name:'人工项目群',sender:'人工成员',occurred_at:row.record.occurred_at,text:row.record.text}],total:2,has_more:true,next_query:{action:'search',before_id:row.id,before_at:row.record.occurred_at},scope:'人工账号的已导入记录'}}],artifacts:[{id:'authored-doc',title:'测试待办',content:'# 测试待办\n\n周五完成报告。'}],steps:['正在检索本地记录'],error:null as string|null,input_tokens:120,output_tokens:40};
        if(String(args.prompt).includes('停止'))await new Promise<void>(resolve=>{stop=()=>{result.state='cancelled';result.error='任务已停止';result.text='';result.citations=[];result.blocks=[];result.artifacts=[];resolve();};});
        else {
          channel.onmessage({type:'sources',citations:result.citations});
          channel.onmessage({type:'result',block:result.blocks[0]});
          channel.onmessage({type:'delta',text:'周五完成报告。'});
          await new Promise(resolve=>setTimeout(resolve,250));
          channel.onmessage({type:'document',artifact:result.artifacts[0]});
        }
        const finalResult={...result,selection:args.selection,scope:args.scope};
        stop=null;turns.push({id:args.runId,prompt:args.prompt,result:finalResult});return finalResult;
      }
      throw new Error('Unmocked command '+command);
    }};
  });
  await page.goto('/');await page.getByRole('button',{name:'AI',exact:true}).click();
  await page.getByRole('button',{name:'设置',exact:true}).click();
  await page.getByLabel('模型名称',{exact:true}).fill('authored-model');
  await page.getByLabel('API Key',{exact:true}).fill('authored-secret');
  await page.getByRole('button',{name:'保存并测试连接'}).click();
  await expect(page.getByRole('status').filter({hasText:'连接正常'})).toBeVisible();
  await expect(page.getByLabel('API Key',{exact:true})).toHaveValue('');
  await page.screenshot({path:'artifacts/ui/ai-settings.png',fullPage:true});
  await page.getByRole('button',{name:'关闭设置'}).click();
  await page.getByRole('textbox',{name:'发送给 AI 的任务'}).fill('找报告待办并生成文件');
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.getByText('已完成 · 输入 120 / 输出 40 tokens')).toBeVisible();
  await page.getByRole('button',{name:'保存文件',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'文件已保存'})).toBeVisible();
  await page.screenshot({path:'artifacts/ui/ai-result.png',fullPage:true});
  await expect(page.getByRole('region',{name:'检索结果',exact:true})).toBeVisible();
  await expect(page.getByText('本批 1 / 匹配 2 条')).toBeVisible();
  await page.getByRole('button',{name:'继续查找',exact:true}).click();
  await expect(page.getByText('已关联所选查询')).toBeVisible();
  await expect(page.getByRole('textbox',{name:'发送给 AI 的任务'})).not.toHaveValue(/authored/);
  await page.getByRole('button',{name:'移除关联',exact:true}).click();
  await page.getByRole('button',{name:'来源',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'对话内来源'})).toBeVisible();
  await expect(page.getByRole('button',{name:'AI',exact:true})).toHaveAttribute('aria-current','page');
  await page.getByRole('button',{name:'前后消息',exact:true}).click();
  await expect(page.locator('.ai-source-anchor')).toHaveCount(1);
  await page.screenshot({path:'artifacts/ui/ai-source.png',fullPage:true});
  await page.getByRole('button',{name:'分享出处',exact:true}).click();
  await expect(page.locator('.ai-source-anchor')).toHaveCount(1);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'artifacts/ui/ai-source-narrow.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.getByRole('button',{name:'让 AI 解释这条记录',exact:true}).click();
  await page.getByRole('button',{name:'替换输入',exact:true}).click();
  await expect(page.getByText('已关联所选原文')).toBeVisible();
  await page.getByRole('button',{name:'移除关联',exact:true}).click();
  await page.setViewportSize({width:1440,height:960});
  await expect(page.getByText('已完成 · 输入 120 / 输出 40 tokens')).toBeVisible();
  await page.getByRole('textbox',{name:'发送给 AI 的任务'}).fill('测试停止任务');
  await page.clock.install();
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.locator('.ai-turn').last()).toContainText('正在检索本地记录');
  await page.clock.fastForward(61000);
  await expect(page.getByText(/已超过一分钟没有新输出/)).toBeVisible();
  await page.getByRole('button',{name:'聊天',exact:true}).click();
  await page.getByRole('button',{name:'AI',exact:true}).click();
  await page.getByRole('button',{name:'停止任务'}).click();
  await expect(page.getByText('任务已停止',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.getByRole('button',{name:'新建对话',exact:true}).click();
  await expect(page.locator('.ai-turn')).toHaveCount(0);
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.locator('.ai-sessions button').first().click();
  await expect(page.locator('.ai-turn')).toHaveCount(2);
  await expect(page.getByRole('region',{name:'检索结果',exact:true})).toBeVisible();
  await page.evaluate(()=>{(window as unknown as Record<string,unknown>).__AI_SOURCE_FAIL__=true;});
  await page.getByRole('button',{name:'来源',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'对话内来源'})).toContainText('人工测试：账号范围已变化');
  await expect(page.locator('.ai-inspector .ai-source-record')).toHaveCount(0);
  await page.evaluate(()=>{(window as unknown as Record<string,unknown>).__AI_SOURCE_FAIL__=false;});
  await page.getByRole('button',{name:'重新读取',exact:true}).click();
  await page.getByRole('button',{name:'让 AI 解释这条记录',exact:true}).click();
  await page.getByRole('button',{name:'发送任务',exact:true}).click();
  await expect(page.locator('.ai-turn')).toHaveCount(3);
  await expect(page.locator('.ai-turn').last()).toContainText('已完成');
  const request=await page.evaluate(()=>(window as unknown as Record<string,unknown>).__AI_LAST_REQUEST__) as {selection:{record_id:string};prompt:string};
  expect(request.selection.record_id).toBe('authored-record');
  expect(request.prompt).not.toContain('authored-record');
  await page.locator('.ai-turn').last().getByRole('button',{name:'再次提问',exact:true}).click();
  await expect(page.getByText('已关联所选原文')).toBeVisible();
  await page.getByRole('button',{name:/检索范围/}).click();
  await page.getByLabel('开始日期',{exact:true}).fill('2026-09-14');
  await page.getByLabel('结束日期',{exact:true}).fill('2026-09-15');
  await page.getByRole('button',{name:'完成',exact:true}).click();
  const composer=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  const savedDraft='人工草稿第一行\n第二行\n第三行\n第四行\n第五行';
  await composer.fill(savedDraft);
  expect(await composer.evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThan(80);
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.getByRole('button',{name:'新建对话',exact:true}).click();
  await expect(composer).toHaveValue('');
  await composer.fill('另一份未发送草稿');
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.locator('.ai-session-title').first().click();
  await expect(composer).toHaveValue(savedDraft);
  await expect(page.getByText('已关联所选原文')).toBeVisible();
  await expect(page.getByRole('button',{name:'检索范围 · 已限定'})).toBeVisible();
  await page.getByRole('button',{name:'对话历史',exact:true}).click();
  await page.getByRole('button',{name:/^重命名 /}).click();
  await page.getByLabel('对话标题').fill('人工重命名对话');
  await page.locator('.ai-session-row').getByRole('button',{name:'保存',exact:true}).click();
  await expect(page.locator('.ai-session-title')).toHaveText('人工重命名对话');
  await page.getByRole('button',{name:'删除 人工重命名对话',exact:true}).click();
  await expect(page.locator('.ai-session-title')).toHaveCount(0);
  await expect(composer).toHaveValue('另一份未发送草稿');
  await page.getByRole('button',{name:'回收站',exact:true}).click();
  await expect(page.getByRole('button',{name:'恢复 人工重命名对话',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'恢复 人工重命名对话',exact:true}).click();
  await page.getByRole('button',{name:'最近对话',exact:true}).click();
  await page.locator('.ai-session-title').click();
  await expect(composer).toHaveValue(savedDraft);
  await expect(page.locator('.ai-turn')).toHaveCount(3);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'artifacts/ui/ai-narrow.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
