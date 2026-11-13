import {test,expect,type Page} from '@playwright/test';

type Draft={text:string;scope:{conversation_id:string;date_from:string;date_until:string}};
type RecoveryState={workspaceFailures:number;draftFailures:number;saveFailure:boolean;rejectRun:boolean;
  delayRun:boolean;delayTest:boolean;workspaceCalls:number;runCalls:number;cancelled:string[];
  drafts:Record<string,Draft>;acceptRun:(()=>void)|null;startTest:(()=>void)|null};
declare global {interface Window {__RECOVERY__:RecoveryState}}

async function fixture(page:Page,options:Partial<RecoveryState>={}){
  await page.addInitScript(options=>{
    const w=window as unknown as Record<string,unknown>;
    w.isTauri=true;w.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    const empty=()=>({text:'',scope:{conversation_id:'',date_from:'',date_until:''}});
    const state:RecoveryState={workspaceFailures:0,draftFailures:0,saveFailure:false,rejectRun:false,
      delayRun:false,delayTest:false,workspaceCalls:0,runCalls:0,cancelled:[],drafts:{},acceptRun:null,startTest:null,...options};
    window.__RECOVERY__=state;
    const sessions=[{id:'existing',title:'人工历史',updated_at:'2026-09-16T00:00:00Z'}];
    let finishTest:(()=>void)|null=null;let testId='';
    w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(command:string,args:Record<string,unknown>)=>{
      if(command==='plugin:event|listen')return 1;
      if(command==='plugin:event|unlisten')return;
      if(command==='auto_sync')return {state:'idle',message:'人工恢复测试',inserted:0,scanned:0,unavailable:0,has_more:false};
      if(command==='ai_settings'||command==='ai_save_settings')return {base_url:'https://example.com/v1',model:'authored',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:false};
      if(command==='ai_workspace'){state.workspaceCalls++;if(state.workspaceFailures-->0)throw new Error('人工账号尚未就绪');return 'authored-account';}
      if(command==='ai_sessions')return sessions;
      if(command==='ai_turns')return [];
      if(command==='ai_draft'){if(state.draftFailures-->0)throw new Error('人工草稿读取失败');return state.drafts[String(args.sessionId)]??empty();}
      if(command==='ai_save_draft'){if(state.saveFailure)throw new Error('人工草稿写入失败');state.drafts[String(args.sessionId)]=args.draft as Draft;return;}
      if(command==='ai_cancel'){state.cancelled.push(String(args.runId));if(args.runId===testId)finishTest?.();return;}
      if(command==='ai_test_connection'){
        return new Promise<string>(resolve=>{
          state.startTest=()=>{testId=String(args.runId);finishTest=()=>resolve('人工测试已停止');(args.events as {onmessage:(v:null)=>void}).onmessage(null);};
          if(!state.delayTest)state.startTest();
        });
      }
      if(command==='ai_run'){
        state.runCalls++;
        if(state.rejectRun)throw new Error('人工后端启动失败');
        if(state.delayRun)await new Promise<void>(resolve=>{state.acceptRun=resolve;});
        (args.events as {onmessage:(v:unknown)=>void}).onmessage({type:'started',session_id:args.sessionId||'new-session'});
        return {state:'completed',text:'人工测试回答',steps:[],blocks:[],citations:[],artifacts:[],error:null,input_tokens:0,output_tokens:0};
      }
      throw new Error('Unexpected authored command '+command);
    }};
  },options);
  await page.goto('/?workspace=ai');
}

test('initial account and draft failures recover automatically without leaving the assistant',async({page})=>{
  await fixture(page,{workspaceFailures:100,draftFailures:1});
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(page.getByRole('alert')).toContainText('人工账号尚未就绪');
  await expect(input).toBeDisabled();
  await page.evaluate(()=>{window.__RECOVERY__.workspaceFailures=0;});
  await expect(page.getByRole('alert')).toContainText('人工草稿读取失败',{timeout:12000});
  await page.getByRole('button',{name:'重试连接资料库'}).click();
  await expect(input).toBeEnabled();
  await expect(page.getByRole('button',{name:'重试连接资料库'})).toHaveCount(0);
  await input.fill('账号恢复后可以提问');
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.getByText('人工测试回答',{exact:true})).toBeVisible();
});

test('failed session draft read preserves the current draft and supports retry',async({page})=>{
  await fixture(page);
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(input).toBeEnabled();await input.fill('当前草稿不要丢');
  await page.evaluate(()=>{window.__RECOVERY__.draftFailures=1;});
  await page.getByRole('button',{name:'对话历史'}).click();
  await page.locator('.ai-session-title').click();
  await expect(page.getByRole('alert')).toContainText('人工草稿读取失败');
  await expect(input).toBeEnabled();await expect(input).toHaveValue('当前草稿不要丢');
  await page.locator('.ai-session-title').click();
  await expect(input).toHaveValue('');
  await page.getByRole('button',{name:'对话历史'}).click();
  await page.getByRole('button',{name:'新建对话',exact:true}).click();
  await expect(input).toHaveValue('当前草稿不要丢');
});

test('failed saving or rejected startup keeps the prompt until the host accepts it',async({page})=>{
  await fixture(page,{saveFailure:true});
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(input).toBeEnabled();await input.fill('写入失败也要保留的问题');
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.locator('.ai-turn').last()).toContainText('人工草稿写入失败');
  await expect(input).toHaveValue('写入失败也要保留的问题');
  expect(await page.evaluate(()=>window.__RECOVERY__.runCalls)).toBe(0);
  await page.evaluate(()=>{window.__RECOVERY__.saveFailure=false;window.__RECOVERY__.rejectRun=true;});
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.locator('.ai-turn').last()).toContainText('人工后端启动失败');
  await expect(input).toHaveValue('写入失败也要保留的问题');
  expect(await page.evaluate(()=>window.__RECOVERY__.drafts[''].text)).toBe('写入失败也要保留的问题');
  await page.evaluate(()=>{window.__RECOVERY__.rejectRun=false;});
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.getByText('人工测试回答',{exact:true})).toBeVisible();
  await expect(input).toHaveValue('');
});

test('a late host start does not erase the next question typed while waiting',async({page})=>{
  await fixture(page,{delayRun:true});
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(input).toBeEnabled();await input.fill('第一个问题');
  await page.getByRole('button',{name:'发送任务'}).click();
  await expect.poll(()=>page.evaluate(()=>!!window.__RECOVERY__.acceptRun)).toBe(true);
  await input.fill('下一条问题正在编辑');
  await page.evaluate(()=>window.__RECOVERY__.acceptRun?.());
  await expect(page.getByText('人工测试回答',{exact:true})).toBeVisible();
  await expect(input).toHaveValue('下一条问题正在编辑');
  await expect.poll(()=>page.evaluate(()=>window.__RECOVERY__.drafts['new-session']?.text)).toBe('下一条问题正在编辑');
});

test('closing connection settings also cancels a test that starts late',async({page})=>{
  await fixture(page,{delayTest:true});
  await page.getByRole('button',{name:'设置模型',exact:true}).first().click();
  await page.getByRole('button',{name:'保存并测试连接'}).click();
  await expect(page.getByText('正在测试连接，可关闭窗口停止测试；已保存的设置会保留。')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>window.__RECOVERY__.cancelled.length)).toBe(1);
  await page.evaluate(()=>window.__RECOVERY__.startTest?.());
  await expect.poll(()=>page.evaluate(()=>window.__RECOVERY__.cancelled.length)).toBe(2);
  const ids=await page.evaluate(()=>window.__RECOVERY__.cancelled);
  expect(ids[0]).toBe(ids[1]);
  await page.getByRole('button',{name:'设置模型',exact:true}).first().click();
  await expect(page.getByRole('button',{name:'保存设置',exact:true})).toBeEnabled();
});

test('empty welcome stays at top and category recovery retains the search term',async({page})=>{
  await page.setViewportSize({width:1280,height:720});await page.goto('/?workspace=ai');
  await expect(page.getByRole('heading',{name:'今天干了啥'})).toBeInViewport();
  expect(await page.locator('.ai-transcript').evaluate(el=>el.scrollTop)).toBe(0);
  await page.screenshot({path:'artifacts/ui/ai-recovery-home.png'});
  await page.getByRole('button',{name:'设置模型 API',exact:true}).click();
  await expect(page.getByRole('button',{name:'保存设置',exact:true})).toBeInViewport();
  await page.screenshot({path:'artifacts/ui/ai-recovery-settings.png'});
  await page.keyboard.press('Escape');
  await page.goto('/');await page.getByRole('textbox',{name:'搜索内容'}).fill('项目');
  await expect(page.getByText('个人分类中没有找到相关内容',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'查看全部会话中的 1 个结果'}).click();
  await expect(page.getByRole('textbox',{name:'搜索内容'})).toHaveValue('项目');
  await expect(page.locator('.record-row')).toHaveCount(1);
  await page.getByRole('button',{name:'AI',exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('heading',{name:'今天干了啥'})).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({path:'artifacts/ui/ai-recovery-narrow.png'});
});
