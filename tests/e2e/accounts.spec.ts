import {test,expect,type Page} from '@playwright/test';

async function setup(page:Page,path='/'){
  await page.addInitScript(()=>{
    const w=window as unknown as Record<string,any>;
    const state={selected:'account-a',drafts:{} as Record<string,any>,failSave:false,failSwitch:false,runFinish:null as null|(()=>void),holdQuery:false,releaseQuery:null as null|(()=>void)};
    w.__ACCOUNTS_TEST__=state;w.isTauri=true;w.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    const row=(id:string)=>({id:`${id}-record`,source:'wechat',account_id:id,stream_id:'authored',saved:true,record:{source_id:'same',conversation_id:'same-contact',conversation_name:'共同联系人',kind:'text',title:'',text:id==='account-a'?'甲账号专属内容':'乙账号专属内容',occurred_at:'2026-09-16T00:00:00Z',details:{category:'private',sender:'人工联系人',sender_id:'contact'}}});
    w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},convertFileSrc:(s:string)=>s,invoke:async(command:string,args:Record<string,any>)=>{
      if(command==='plugin:event|listen')return 1;if(command==='plugin:event|unlisten')return;
      if(command==='library_accounts')return {accounts:[{account_id:'account-a',name:'人工账号甲',records:1},{account_id:'account-b',name:'人工账号乙',records:1}],selected:state.selected,live_account:'account-a',detection_error:null};
      if(command==='select_library_account'){if(state.failSwitch)throw new Error('人工切换失败');state.selected=args.accountId;return;}
      if(command==='auto_sync')return {state:'synced',message:'人工测试资料',inserted:0,scanned:0,unavailable:0,has_more:false};
      if(command==='list_conversations')return [{account_id:state.selected,conversation_id:'same-contact',name:'共同联系人',last_at:'2026-09-16T00:00:00Z',preview:row(state.selected).record.text,count:1,category:'private'}];
      if(command==='query_records'){
        const id=args.query.account_id;
        if(id!==state.selected)throw new Error('查询账号范围不一致');
        if(state.holdQuery){state.holdQuery=false;await new Promise<void>(resolve=>state.releaseQuery=resolve);}
        return {records:[row(id)],total:1};
      }
      if(command==='get_stats')return {total:1,saved:1,wechat:1,demo:0};
      if(command==='date_buckets')return [];
      if(command==='ai_settings')return {base_url:'https://example.com/v1',model:'authored',protocol:'chat_completions',max_steps:12,max_output_tokens:4096,has_api_key:true};
      if(command==='ai_workspace')return state.selected;
      if(command==='ai_sessions')return [{id:state.selected+'-session',title:state.selected==='account-a'?'甲账号历史':'乙账号历史',updated_at:'2026-09-16T00:00:00Z'}];
      if(command==='ai_turns')return [];
      if(command==='ai_draft')return state.drafts[args.accountKey+':'+args.sessionId]??{text:'',scope:{conversation_id:'',date_from:'',date_until:''}};
      if(command==='ai_save_draft'){if(state.failSave)throw new Error('人工草稿保存失败');if(args.accountKey!==state.selected)throw new Error('草稿账号范围不一致');state.drafts[args.accountKey+':'+args.sessionId]=args.draft;return;}
      if(command==='ai_run'){await new Promise<void>(resolve=>state.runFinish=resolve);return {state:'completed',text:'人工回答',steps:[],blocks:[],citations:[],artifacts:[],error:null,input_tokens:0,output_tokens:0};}
      if(command==='ai_cancel'){state.runFinish?.();return;}
      throw new Error('Unexpected authored command '+command);
    }};
  });
  await page.goto(path);
  await expect(page.locator('.account-trigger')).toContainText('人工账号甲');
}
async function select(page:Page,name:string){
  await page.getByRole('button',{name:'切换账号资料库'}).click();
  await page.locator('.account-option').filter({hasText:name}).click();
}

test('switching isolates all library views and discards a late old-account query',async({page})=>{
  await setup(page);
  await page.setViewportSize({width:1280,height:720});
  await page.getByRole('button',{name:'切换账号资料库'}).click();
  await page.screenshot({path:'artifacts/ui/accounts-library.png'});
  await page.keyboard.press('Escape');
  await expect(page.locator('.messages')).toContainText('甲账号专属内容');
  await page.evaluate(()=>{(window as any).__ACCOUNTS_TEST__.holdQuery=true;});
  await page.getByRole('textbox',{name:'搜索内容'}).fill('专属');
  await expect.poll(()=>page.evaluate(()=>!!(window as any).__ACCOUNTS_TEST__.releaseQuery)).toBe(true);
  await select(page,'人工账号乙');
  await expect(page.locator('.account-trigger')).toContainText('本地历史资料');
  await expect(page.locator('.messages')).toContainText('乙账号专属内容');
  await page.evaluate(()=>(window as any).__ACCOUNTS_TEST__.releaseQuery());
  await expect(page.locator('.messages')).not.toContainText('甲账号专属内容');
  await expect(page.getByRole('textbox',{name:'搜索内容'})).toHaveValue('');
  await page.getByRole('button',{name:'收藏',exact:true}).click();
  await expect(page.locator('.record-list')).toContainText('乙账号专属内容');
  await page.getByRole('button',{name:'资料',exact:true}).click();
  await expect(page.locator('.record-list')).toContainText('乙账号专属内容');
  await page.getByRole('button',{name:'AI',exact:true}).click();
  await page.getByRole('button',{name:'对话历史'}).click();
  await expect(page.locator('.ai-sessions')).toContainText('乙账号历史');
  await expect(page.locator('.ai-sessions')).not.toContainText('甲账号历史');
});

test('standalone AI preserves separate account drafts and histories',async({page})=>{
  await setup(page,'/?workspace=ai');
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(input).toBeEnabled();await input.fill('甲账号未发出的草稿');
  await select(page,'人工账号乙');await expect(input).toHaveValue('');
  await input.fill('乙账号未发出的草稿');
  await select(page,'人工账号甲');await expect(input).toHaveValue('甲账号未发出的草稿');
  await select(page,'人工账号乙');await expect(input).toHaveValue('乙账号未发出的草稿');
  await page.getByRole('button',{name:'切换账号资料库'}).click();
  await page.screenshot({path:'artifacts/ui/accounts-ai.png'});
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.account-trigger .avatar')).toBeVisible();
  await expect(page.getByRole('region',{name:'账号资料库'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/ui/accounts-narrow.png'});
  await page.keyboard.press('Escape');await expect(page.getByRole('region',{name:'账号资料库'})).toHaveCount(0);
});

test('save or host switch failure keeps the current account and input',async({page})=>{
  await setup(page,'/?workspace=ai');
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(input).toBeEnabled();await input.fill('失败也不能丢失');
  await page.evaluate(()=>{(window as any).__ACCOUNTS_TEST__.failSave=true;});
  await select(page,'人工账号乙');
  await expect(page.locator('.account-popover')).toContainText('人工草稿保存失败');
  await expect(input).toHaveValue('失败也不能丢失');await expect(page.locator('.account-trigger')).toContainText('人工账号甲');
  await page.evaluate(()=>{const s=(window as any).__ACCOUNTS_TEST__;s.failSave=false;s.failSwitch=true;});
  await page.locator('.account-option').filter({hasText:'人工账号乙'}).click();
  await expect(page.locator('.account-popover')).toContainText('人工切换失败');
  await expect(input).toHaveValue('失败也不能丢失');
  await page.evaluate(()=>{(window as any).__ACCOUNTS_TEST__.failSwitch=false;});
  await page.locator('.account-option').filter({hasText:'人工账号乙'}).click();
  await expect(page.locator('.account-trigger')).toContainText('人工账号乙');await expect(input).toHaveValue('');
});

test('a running AI task prevents changing the selected account',async({page})=>{
  await setup(page,'/?workspace=ai');
  const input=page.getByRole('textbox',{name:'发送给 AI 的任务'});
  await expect(input).toBeEnabled();await input.fill('人工慢任务');await page.getByRole('button',{name:'发送任务'}).click();
  await expect(page.getByRole('button',{name:'停止任务'})).toBeVisible();
  await select(page,'人工账号乙');
  await expect(page.locator('.account-popover')).toContainText('请先停止或等待 AI 任务完成');
  expect(await page.evaluate(()=>(window as any).__ACCOUNTS_TEST__.selected)).toBe('account-a');
  await page.keyboard.press('Escape');await page.getByRole('button',{name:'停止任务'}).click();
  await expect(page.getByRole('button',{name:'停止任务'})).toHaveCount(0);
  await select(page,'人工账号乙');await expect(page.locator('.account-trigger')).toContainText('人工账号乙');
});
