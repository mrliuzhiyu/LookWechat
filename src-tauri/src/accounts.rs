use super::*;

#[derive(Default)]
pub struct AccountRuntime(pub Mutex<Option<String>>);

pub fn selected(app: &tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(app.state::<AccountRuntime>().0.lock().map_err(|_| "账号状态不可用")?.clone())
}

pub fn scoped(app: &tauri::AppHandle, mut query: Query) -> Result<Query, String> {
    let account=selected(app)?.ok_or("请先选择要查看的账号资料库")?;
    if !query.account_id.is_empty() && query.account_id!=account { return Err("账号已切换，请重新查看内容".into()); }
    query.account_id=account; query.source="wechat".into();
    Ok(query)
}

#[tauri::command]
pub async fn library_accounts(app: tauri::AppHandle) -> Result<Value,String> {
    let live_result=tokio::time::timeout(Duration::from_secs(5),collector(json!({"method":"active_account","allow_offline":true}))).await
        .unwrap_or_else(|_|Err("登录状态确认超时".into()));
    let (live, detection_error)=match live_result {
        Ok(result) => match result.get("account_id") {
            Some(Value::String(id)) if !id.is_empty() => (Some(id.clone()),None),
            Some(Value::Null) => (None,None),
            _ => (None,Some("暂时无法确认微信登录状态".to_string())),
        },
        Err(_) => (None,Some("暂时无法确认微信登录状态，仍可选择本地资料库".to_string())),
    };
    let rows={
        let state=app.state::<AppStore>();
        let store=state.0.lock().map_err(|_| "资料库不可用")?;
        let mut rows=store_error(store.library_accounts())?;
        if let Some(id)=&live {
            if !rows.iter().any(|r| &r.account_id==id) {rows.push(store_error(store.library_account(id,0))?);}
        }
        rows
    };
    let runtime=app.state::<AccountRuntime>();
    let mut current=runtime.0.lock().map_err(|_| "账号状态不可用")?;
    if current.is_none() && detection_error.is_none() {
        *current=live.clone().or_else(|| if rows.len()==1 {Some(rows[0].account_id.clone())} else {None});
    }
    Ok(json!({"accounts":rows,"selected":*current,"live_account":live,"detection_error":detection_error}))
}

#[tauri::command]
pub async fn select_library_account(app:tauri::AppHandle,account_id:String) -> Result<(),String> {
    // Switching cannot race a model call, settings write, or history mutation.
    let ai=app.state::<ai::AiRuntime>();
    let _guard=ai.begin("account-switch".into())?;
    let imported={
        let state=app.state::<AppStore>();
        let store=state.0.lock().map_err(|_| "资料库不可用")?;
        store_error(store.account_stats(&account_id))?.total>0
    };
    if !imported {
        let listed=library_accounts(app.clone()).await?;
        if listed["live_account"].as_str()!=Some(&account_id) {
            return Err("此账号尚无本地资料，请先在官方微信中登录并等待导入".into());
        }
    }
    *app.state::<AccountRuntime>().0.lock().map_err(|_| "账号状态不可用")?=Some(account_id);
    Ok(())
}
