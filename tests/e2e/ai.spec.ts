import {test,expect} from '@playwright/test';
test.setTimeout(120000);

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
    const sessions:{id:string;title:string;updated_at:string}[]=[];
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
      if(command==='ai_sessions')return sessions;
      if(command==='ai_turns')return turns;
      if(command==='ai_record')return row;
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
        stop=null;turns.push({id:args.runId,prompt:args.prompt,result});return result;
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
  await expect(page.getByText('文件已保存',{exact:true})).toBeVisible();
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
  await expect(page.getByText('已关联所选原文')).toBeVisible();
  await page.getByRole('button',{name:'移除关联',exact:true}).click();
  await page.setViewportSize({width:1440,height:960});
  await expect(page.getByText('已完成 · 输入 120 / 输出 40 tokens')).toBeVisible();
  await page.getByRole('textbox',{name:'发送给 AI 的任务'}).fill('测试停止任务');
  await page.getByRole('button',{name:'发送任务'}).click();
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
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'artifacts/ui/ai-narrow.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
