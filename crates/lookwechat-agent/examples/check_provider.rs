//! Manual opt-in provider check. Never prints credentials, model output or source content.
//! Run with an explicit AI database path. `models` and `test` use no WeChat data.
use lookwechat_agent::{runtime, settings::SettingsInput, storage::AgentStore};
use serde_json::json;
use std::time::Duration;

#[tokio::main]
async fn main() {
    if let Err(error) = check().await {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

async fn check() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let db_path = args.get(1).ok_or("Specify existing AI database")?;
    if !std::path::Path::new(db_path).is_file() { return Err("AI database missing".into()); }
    let mut db = AgentStore::open(db_path)?;
    let mut settings = db.settings()?;
    let key = settings.api_key()?;
    println!("credential_readable={}", !key.is_empty());
    match args.get(2).map(String::as_str) {
        Some("library") => {
            use runtime::{RunContext, RunResult};
            use std::{path::PathBuf, sync::{Arc, Mutex}};
            let library = PathBuf::from(args.get(3).ok_or("Specify application library path")?);
            let collector = PathBuf::from(args.get(4).ok_or("Specify collector executable")?);
            let account = library_account(library.clone(), collector.clone()).await?;
            let expected = account.clone();
            let gate_library = library.clone();
            let gate: runtime::Gate = Arc::new(move || {
                let path=gate_library.clone(); let collector=collector.clone(); let expected=expected.clone();
                Box::pin(async move {
                    if library_account(path,collector).await? != expected {return Err("Account scope changed".into());}
                    Ok(())
                })
            });
            let id = uuid::Uuid::new_v4().to_string();
            let prompt="请实际调用 wechat_library 检索本机已导入的聊天中包含‘项目’的近期记录，概括最多三条并逐条附上精确消息来源。只查一页，不需要报告文件；如果没有命中，如实说明。说明只覆盖本机已导入数据。";
            db.begin(&id,None,&account,prompt)?;
            let context=RunContext { documents: None,path:library.clone(),account:account.clone(),gate,events:Arc::new(|_|{}),
                cancel:tokio_util::sync::CancellationToken::new(),result:Arc::new(Mutex::new(RunResult::running()))};
            let result=runtime::run(settings,key,prompt.into(),vec![],context).await;
            db.finish(&id,&result)?;
            let library=lookwechat_core::Store::open_read_only(library).map_err(|_|"Library read failed")?;
            let scoped=result.citations.iter().all(|citation| library.get_record(&citation.id)
                .is_ok_and(|row| row.account_id==account && row.source=="wechat"));
            let cited=result.citations.iter().filter(|citation| result.text.contains(&format!("[[record:{}]]",citation.id))).count();
            println!("{}", json!({"state":result.state,"sources":result.citations.len(),"cited_sources":cited,
                "all_sources_account_scoped":scoped,"steps":result.steps.len(),"input_tokens":result.input_tokens,
                "output_tokens":result.output_tokens,"saved_to_ai_history":true}));
            if result.state!="completed" || !scoped || cited==0 {return Err("Library verification incomplete; inspect task in app".into());}
        }
        Some("models") => {
            let http = reqwest::Client::builder().timeout(Duration::from_secs(40))
                .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| "HTTP init failed")?;
            for suffix in ["/models", "/v1/models"] {
                let url = format!("{}{suffix}",settings.base_url.trim_end_matches('/'));
                let response = http.get(&url).bearer_auth(&key).send().await.map_err(|_| "HTTP request failed")?;
                let status = response.status().as_u16();
                let data: serde_json::Value = response.json().await.unwrap_or_default();
                let models: Vec<&str> = data["data"].as_array().into_iter().flatten()
                    .filter_map(|m|m["id"].as_str()).filter(|s|s.len()<200 && !s.chars().any(char::is_control)).collect();
                println!("{}", json!({"path":suffix,"status":status,"models":models}));
            }
        }
        Some("test") | Some("configure") => {
            // Changing path is allowed only on the SAME origin; never forward a stored key elsewhere.
            if let Some(base) = args.get(3) {
                let old = url::Url::parse(&settings.base_url).map_err(|_| "Invalid old URL")?;
                let next = url::Url::parse(base).map_err(|_| "Invalid new URL")?;
                if old.origin()!=next.origin() { return Err("Endpoint origin must remain unchanged".into()); }
                settings.base_url=base.clone();
            }
            if let Some(model) = args.get(4) { settings.model=model.clone(); }
            if let Some(protocol) = args.get(5) { settings.protocol=protocol.clone(); }
            settings.validate()?;
            println!("{}",json!({"base_url":settings.base_url,"model":settings.model,"protocol":settings.protocol}));
            println!("{}", runtime::test_connection(&settings,&key).await?);
            if args[2]=="configure" {
                db.save_settings(SettingsInput{base_url:settings.base_url,model:settings.model,protocol:settings.protocol,
                    max_steps:settings.max_steps,max_output_tokens:settings.max_output_tokens,api_key:Some(key)})?;
                println!("settings_saved=true");
            }
        }
        _ => return Err("Use models | test | configure [same-origin-base model protocol] | library LIBRARY COLLECTOR".into()),
    }
    Ok(())
}

async fn library_account(path: std::path::PathBuf, collector: std::path::PathBuf) -> Result<String,String> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    let mut cmd=tokio::process::Command::new(collector);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child=cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true)
        .spawn().map_err(|_|"Collector failed")?;
    let mut stdin=child.stdin.take().ok_or("Collector input failed")?;
    stdin.write_all(b"{\"protocol_version\":1,\"id\":\"ai-check\",\"method\":\"active_account\",\"allow_offline\":true}\n")
        .await.map_err(|_|"Collector write failed")?;
    drop(stdin);
    let output=tokio::time::timeout(Duration::from_secs(180),child.wait_with_output()).await
        .map_err(|_|"Collector timed out")?.map_err(|_|"Collector failed")?;
    let value:serde_json::Value=serde_json::from_slice(&output.stdout).map_err(|_|"Collector response invalid")?;
    if !output.status.success() || value["ok"]!=true || value["id"]!="ai-check" || value["protocol_version"]!=1 {
        return Err("Cannot confirm account scope".into());
    }
    let live=match value["result"].get("account_id") {
        Some(serde_json::Value::Null)=>None,
        Some(serde_json::Value::String(s)) if !s.is_empty()=>Some(s.as_str()),
        _=>return Err("Invalid account scope".into()),
    };
    lookwechat_core::Store::open_read_only(path).map_err(|_|"Library unavailable")?
        .agent_account(live).map_err(|e|e.to_string())
}
