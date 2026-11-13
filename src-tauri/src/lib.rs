use base64::Engine;
use lookwechat_core::{Conversation, ImportResult, Page, Query, RecordBatch, Stats, Store};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
mod playback;
mod ai;
mod accounts;
use playback::{prepare_media, cancel_media, MediaRuntime};

struct AppStore(Mutex<Store>);
struct SyncRuntime {
    running: AtomicBool,
    status: Mutex<Value>,
    finished: Mutex<Option<Instant>>,
}
struct LiveRuntime(SyncRuntime);
fn store_error<T>(result: lookwechat_core::Result<T>) -> Result<T, String> {
    result.map_err(|e| e.to_string())
}

#[tauri::command]
async fn query_records(app: tauri::AppHandle, query: Query, state: State<'_, AppStore>) -> Result<Page, String> {
    let query=accounts::scoped(&app,query)?;
    let store = state.0.lock().map_err(|_| "数据服务暂不可用")?;
    let mut page = store_error(store.query(&query))?;
    for row in &mut page.records {
        store_error(store.decorate(row))?;
    }
    Ok(page)
}
#[tauri::command]
async fn get_stats(app: tauri::AppHandle, state: State<'_, AppStore>) -> Result<Stats, String> {
    let account=accounts::selected(&app)?.ok_or("请先选择账号资料库")?;
    store_error(state.0.lock().map_err(|_| "数据服务暂不可用")?.account_stats(&account))
}
#[tauri::command]
fn set_saved(id: String, saved: bool, state: State<AppStore>) -> Result<(), String> {
    store_error(
        state
            .0
            .lock()
            .map_err(|_| "数据服务暂不可用")?
            .set_saved(&id, saved),
    )
}
#[tauri::command]
fn import_demo(state: State<AppStore>) -> Result<ImportResult, String> {
    let batch: RecordBatch = serde_json::from_str(include_str!("../../fixtures/demo.json"))
        .map_err(|e| e.to_string())?;
    store_error(
        state
            .0
            .lock()
            .map_err(|_| "数据服务暂不可用")?
            .ingest(&[batch]),
    )
}

async fn collector(mut request: Value) -> Result<Value, String> {
    let id = "lookwechat-v1";
    request["protocol_version"] = json!(1);
    request["id"] = json!(id);
    let mut command = collector_command()?;
    command
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|_| "采集程序无法启动，请检查 Python 依赖或重新安装应用")?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(format!("{request}\n").as_bytes())
            .await
            .map_err(|_| "无法发送采集请求")?;
        stdin.shutdown().await.map_err(|_| "无法完成采集请求")?;
    }
    let output = tokio::time::timeout(Duration::from_secs(180), child.wait_with_output())
        .await
        .map_err(|_| "读取超时，已导入内容保留，请稍后重试")?
        .map_err(|_| "采集进程异常退出")?;
    if !output.status.success() {
        return Err("采集进程异常退出，请检查依赖".into());
    }
    let response: Value =
        serde_json::from_slice(&output.stdout).map_err(|_| "采集程序返回了无效数据")?;
    if response["protocol_version"] != 1 || response["id"] != id {
        return Err("采集程序协议不匹配".into());
    }
    if response["ok"] != true {
        return Err(response["error"]["message"]
            .as_str()
            .unwrap_or("读取失败")
            .into());
    }
    Ok(response["result"].clone())
}

fn collector_command() -> Result<tokio::process::Command, String> {
    let mut command = if cfg!(debug_assertions) {
        let local = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(if cfg!(windows) {
            "../.venv/Scripts/python.exe"
        } else {
            "../.venv/bin/python"
        });
        let program = std::env::var("LOOKWECHAT_PYTHON").unwrap_or_else(|_| {
            if local.exists() {
                local.to_string_lossy().into()
            } else {
                "python".into()
            }
        });
        let mut cmd = tokio::process::Command::new(program);
        cmd.arg(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../collector/entry.py"));
        cmd
    } else {
        let exe = std::env::current_exe().map_err(|_| "无法定位采集程序")?;
        let name = if cfg!(windows) {
            "lookwechat-collector.exe"
        } else {
            "lookwechat-collector"
        };
        tokio::process::Command::new(exe.parent().ok_or("无法定位应用目录")?.join(name))
    };
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    Ok(command)
}

#[tauri::command]
async fn probe_wechat() -> Result<Value, String> {
    collector(json!({"method":"probe"})).await
}

#[tauri::command]
async fn auto_sync(app: tauri::AppHandle) -> Result<Value, String> {
    ensure_live_reader(&app)?;
    let state = app.state::<SyncRuntime>();
    let waiting = state.status.lock().map_err(|_| "同步状态不可用")?["state"] == "waiting";
    let recent = state
        .finished
        .lock()
        .map_err(|_| "同步状态不可用")?
        .is_some_and(|last| last.elapsed() < Duration::from_secs(if waiting { 8 } else { 120 }));
    if !recent
        && state
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    {
        *state.status.lock().map_err(|_| "同步状态不可用")? = json!({"state":"reading","message":"正在读取微信内容，可先查看已导入部分","inserted":0,"scanned":0,"unavailable":0,"has_more":true});
        let task_app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(message) = run_live_sync(&task_app).await {
                if let Ok(mut status) = task_app.state::<SyncRuntime>().status.lock() {
                    status["state"] = json!("error");
                    status["message"] = json!(message);
                    status["has_more"] = json!(false);
                }
            }
            let runtime = task_app.state::<SyncRuntime>();
            if let Ok(mut ended) = runtime.finished.lock() {
                *ended = Some(Instant::now());
            }
            runtime.running.store(false, Ordering::SeqCst);
        });
    }
    let mut value = state.status.lock().map_err(|_| "同步状态不可用")?.clone();
    let live = app
        .state::<LiveRuntime>()
        .0
        .status
        .lock()
        .map_err(|_| "消息状态不可用")?
        .clone();
    value["live_state"] = live["state"].clone();
    value["live_inserted"] = live["inserted"].clone();
    value["live_cycle_ms"] = live["cycle_ms"].clone();
    value["live_updated_ms"] = live["updated_at_ms"].clone();
    value["background_message"] = value["message"].clone();
    if live["state"] == "watching" {
        value["message"] = json!(if value["state"]=="error" {
            "新消息持续更新 · 附件整理失败，将自动重试"
        } else if state.running.load(Ordering::SeqCst) {
            "新消息持续更新 · 历史内容在后台整理"
        } else if value["unavailable"].as_u64().unwrap_or(0)>0 {
            "新消息持续更新 · 部分附件暂不可读"
        } else {
            "新消息持续更新"
        });
    } else if live["state"] == "connecting" {
        value["message"] = json!("正在连接消息更新，已有聊天可查看");
    } else if live["state"] == "partial" {
        value["message"] = json!("新消息正在更新，部分消息库待重试");
    } else if live["state"] == "error" || live["state"] == "reconnecting" {
        value["message"] = json!("消息连接正在重试，已有聊天可查看");
    } else if live["state"] == "waiting" {
        value["message"] = json!("登录微信后自动跟进新消息");
    }
    Ok(value)
}

fn ensure_live_reader(app: &tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<LiveRuntime>();
    let recent = state
        .0
        .finished
        .lock()
        .map_err(|_| "消息状态不可用")?
        .is_some_and(|last| last.elapsed() < Duration::from_secs(8));
    if !recent
        && state
            .0
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    {
        *state.0.status.lock().map_err(|_| "消息状态不可用")? =
            json!({"state":"connecting","inserted":0});
        let task = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(message) = run_collector_stream(&task, "watch_live").await {
                if let Ok(mut status) = task.state::<LiveRuntime>().0.status.lock() {
                    *status = json!({"state":"error","message":message});
                }
            }
            let runtime = task.state::<LiveRuntime>();
            if let Ok(mut finished) = runtime.0.finished.lock() {
                *finished = Some(Instant::now());
            }
            runtime.0.running.store(false, Ordering::SeqCst);
        });
    }
    Ok(())
}

async fn run_live_sync(app: &tauri::AppHandle) -> Result<(), String> {
    run_collector_stream(app, "sync_live").await?;
    let messages = app
        .state::<SyncRuntime>()
        .status
        .lock()
        .map_err(|_| "同步状态不可用")?
        .clone();
    if messages["state"] == "waiting" {
        return Ok(());
    }
    run_collector_stream(app, "restore_audio").await?;
    let audio_unavailable=app.state::<SyncRuntime>().status.lock().map_err(|_|"同步状态不可用")?["unavailable"].as_u64().unwrap_or(0);
    run_collector_stream(app, "restore_visuals").await?;
    let runtime = app.state::<SyncRuntime>();
    let mut status = runtime.status.lock().map_err(|_| "同步状态不可用")?;
    status["inserted"] = messages["inserted"].clone();
    let unavailable =
        status["unavailable"].as_u64().unwrap_or(0) + messages["unavailable"].as_u64().unwrap_or(0)+audio_unavailable;
    status["unavailable"] = json!(unavailable);
    if unavailable > 0 {
        status["state"] = json!("partial");
    }
    Ok(())
}

async fn run_collector_stream(app: &tauri::AppHandle, method: &str) -> Result<(), String> {
    let live = method == "watch_live";
    let background_state = app.state::<SyncRuntime>();
    let live_state = app.state::<LiveRuntime>();
    let runtime = if live {
        &live_state.0
    } else {
        &*background_state
    };
    let cursors = {
        let state = app.state::<AppStore>();
        let store = state.0.lock().map_err(|_| "资料库不可用")?;
        store_error(if live { store.watch_cursors() } else { store.cursors() })?
    };
    let id = "lookwechat-live-v2";
    let (visual_manifest, visual_targets) = if method == "restore_visuals" {
        let state = app.state::<AppStore>();
        let store = state.0.lock().map_err(|_| "资料库不可用")?;
        (
            store_error(store.visual_manifest())?,
            store_error(store.visual_targets())?,
        )
    } else {
        (Default::default(), Vec::new())
    };
    let mut command = collector_command()?;
    command
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let mut child = command.spawn().map_err(|_| "采集程序无法启动")?;
    let mut input = child.stdin.take().ok_or("采集输入不可用")?;
    let mut reader = BufReader::new(child.stdout.take().ok_or("采集输出不可用")?);
    input
        .write_all(
            format!(
                "{}\n",
                json!({"protocol_version":2,"id":id,"method":method,"cursors":cursors,"visual_manifest":visual_manifest,"visual_targets":visual_targets,
                    "library_path":if !live {Some(app.path().app_data_dir().map_err(|_| "资料库路径不可用")?.join("lookwechat.sqlite3"))} else {None}})
            )
            .as_bytes(),
        )
        .await
        .map_err(|_| "无法开始读取")?;
    let mut inserted = 0;
    let mut seq = 0;
    loop {
        let mut line = Vec::new();
        let length = tokio::time::timeout(
            Duration::from_secs(180),
            (&mut reader).take(24_000_001).read_until(b'\n', &mut line),
        )
        .await
        .map_err(|_| "读取超时，已提交内容保留")?
        .map_err(|_| "采集连接中断")?;
        if length == 0 || length > 24_000_000 {
            return Err("采集响应中断或超过大小上限，已提交内容保留".into());
        }
        let event: Value = serde_json::from_slice(&line).map_err(|_| "采集批次格式错误")?;
        seq += 1;
        if event["protocol_version"] != 2 || event["id"] != id || event["seq"] != seq {
            return Err("采集确认序列不匹配".into());
        }
        match event["event"].as_str() {
            Some("profiles") | Some("visual") | Some("audio") => {
                {
                    let state = app.state::<AppStore>();
                    let mut store = state.0.lock().map_err(|_| "资料库不可用")?;
                    if event["event"] == "profiles" {
                        store_error(store.ingest_profiles(&event["result"]))?;
                    } else {
                        let directory = app
                            .path()
                            .app_data_dir()
                            .map_err(|_| "图片缓存目录不可用")?
                            .join("assets");
                        if event["event"]=="audio" {store_error(store.persist_audio(&directory,&event["result"]))?;}
                        else {store_error(store.persist_visual(&directory, &event["result"]))?;}
                    }
                }
                if event["event"] == "profiles" || event["result"]["status"] == "ready" {
                    let _ = app.emit("library-updated", json!({"resources":true}));
                }
                input
                    .write_all(
                        format!(
                            "{}\n",
                            json!({"protocol_version":2,"id":id,"seq":seq,"ok":true})
                        )
                        .as_bytes(),
                    )
                    .await
                    .map_err(|_| "资源确认失败，已保存内容保留")?;
            }
            Some("batch") => {
                let observed_at_ms = event["result"]["observed_at_ms"].as_u64();
                let batch: RecordBatch = serde_json::from_value(event["result"].clone())
                    .map_err(|_| "消息批次格式不兼容")?;
                let result = {
                    let state = app.state::<AppStore>();
                    let mut store = state.0.lock().map_err(|_| "资料库不可用")?;
                    store_error(if live {
                        store.ingest_new(&[batch])
                    } else {
                        store.ingest(&[batch])
                    })?
                };
                inserted += result.inserted;
                if result.inserted > 0 {
                    let _ = app.emit("library-updated", json!({"inserted":result.inserted,"live":live,"observed_at_ms":observed_at_ms}));
                }
                input
                    .write_all(
                        format!(
                            "{}\n",
                            json!({"protocol_version":2,"id":id,"seq":seq,"ok":true})
                        )
                        .as_bytes(),
                    )
                    .await
                    .map_err(|_| "入库确认发送失败，可安全重试")?;
                let mut status = runtime.status.lock().map_err(|_| "同步状态不可用")?;
                status["inserted"] = json!(inserted);
                if result.inserted > 0 {
                    status["updated_at_ms"] = json!(std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as u64);
                }
                status["message"] = json!(format!("正在整理 · 本轮已写入 {inserted} 条"));
            }
            Some("status") | Some("end") => {
                let ended = event["event"] == "end";
                let mut status = event["result"].clone();
                status["inserted"] = json!(inserted);
                status["has_more"] = json!(!ended);
                let mut current = runtime.status.lock().map_err(|_| "同步状态不可用")?;
                status["updated_at_ms"] = current["updated_at_ms"].clone();
                *current = status;
                if ended {
                    break;
                }
            }
            Some("error") => {
                return Err(event["result"]["message"]
                    .as_str()
                    .unwrap_or("读取失败")
                    .into())
            }
            _ => return Err("未知采集事件".into()),
        }
    }
    Ok(())
}

#[tauri::command]
async fn list_conversations(
    app: tauri::AppHandle,
    text: String,
    state: State<'_, AppStore>,
) -> Result<Vec<Conversation>, String> {
    let account=accounts::selected(&app)?.ok_or("请先选择账号资料库")?;
    store_error(
        state
            .0
            .lock()
            .map_err(|_| "资料库不可用")?
            .account_conversations(&text,Some(&account)),
    )
}
#[tauri::command]
async fn date_buckets(
    app: tauri::AppHandle,
    query: Query,
    state: State<'_, AppStore>,
) -> Result<Vec<lookwechat_core::DateBucket>, String> {
    let query=accounts::scoped(&app,query)?;
    store_error(
        state
            .0
            .lock()
            .map_err(|_| "资料库不可用")?
            .date_buckets(&query),
    )
}
#[tauri::command]
async fn record_context(id: String, state: State<'_, AppStore>) -> Result<Page, String> {
    let store = state.0.lock().map_err(|_| "资料库不可用")?;
    let mut page = store_error(store.context(&id))?;
    for row in &mut page.records {
        store_error(store.decorate(row))?;
    }
    Ok(page)
}
#[tauri::command]
async fn asset_sources(id: String, state: State<'_, AppStore>) -> Result<Page, String> {
    store_error(
        state
            .0
            .lock()
            .map_err(|_| "资料库不可用")?
            .asset_sources(&id),
    )
}

#[tauri::command]
async fn prepare_asset(app: tauri::AppHandle, id: String, child_path: Option<Vec<usize>>, refresh: Option<bool>) -> Result<Value, String> {
    prepare_asset_impl(app, id, !refresh.unwrap_or(false), child_path.unwrap_or_default()).await
}

fn child_record(mut row:lookwechat_core::Record, path:&[usize]) -> Result<lookwechat_core::Record,String> {
    if path.is_empty(){return Ok(row);}
    if path.len()>4{return Err("转发层级超过查看上限".into());}
    let mut items=&row.record.details["rich"]["items"];
    let mut selected=None;
    for index in path {
        let item=items.as_array().and_then(|a|a.get(*index)).ok_or("转发子消息不存在")?;
        selected=Some(item.clone());items=&item["items"];
    }
    let item=selected.ok_or("转发子消息不存在")?;
    row.record.kind=item["kind"].as_str().unwrap_or("other").into();
    row.record.title=item["title"].as_str().unwrap_or("转发附件").into();
    row.record.text=item["text"].as_str().unwrap_or("").into();
    row.record.details=json!({"attachments":item["attachments"],"raw":{},"origin":"chat"});
    Ok(row)
}
async fn prepare_asset_impl(
    app: tauri::AppHandle,
    id: String,
    cached: bool,
    child_path: Vec<usize>,
) -> Result<Value, String> {
    let row = store_error(
        app.state::<AppStore>()
            .0
            .lock()
            .map_err(|_| "资料库不可用")?
            .get_record(&id),
    )?;
    let row=child_record(row,&child_path)?;
    if row.source != "wechat" {
        return Err("示例内容没有真实附件".into());
    }
    let mut locators: Vec<Value> = row.record.details["attachments"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("locator").cloned())
                .collect()
        })
        .unwrap_or_default();
    if let Some(md5) = row.record.details["sticker_md5"].as_str().filter(|s|s.len()==32 && s.bytes().all(|b|b.is_ascii_hexdigit())) {
        locators.insert(0,json!(format!("sticker/{}",md5.to_ascii_lowercase())));
    }
    if cached {
        let state = app.state::<AppStore>();
        let store = state.0.lock().map_err(|_| "资料库不可用")?;
        for locator in &locators {
            if let Some(mut visual) =
                store_error(store.visual(&row.account_id, locator.as_str().unwrap_or("")))?
            {
                if visual["status"] == "ready"
                    && visual["preview_path"]
                        .as_str()
                        .is_some_and(|p| std::path::Path::new(p).is_file())
                {
                    visual["path"] = visual["preview_path"].clone();
                    visual["name"] = json!(row.record.title);
                    visual["size"] = json!(0);
                    visual["mime"] = json!(match visual["extension"].as_str() {
                        Some("jpg") => "image/jpeg",
                        Some("png") => "image/png",
                        Some("gif") => "image/gif",
                        _ => "image/webp",
                    });
                    return Ok(visual);
                }
            }
        }
    }
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "资料目录不可用")?
        .join("assets");
    std::fs::create_dir_all(&directory).map_err(|_| "无法创建附件目录")?;
    if row.record.details["message_type"] == "sticker" {
        let value=collector(json!({"method":"read_sticker","account_id":row.account_id,"content":row.record.details["raw"]["message_content"]})).await?;
        let state=app.state::<AppStore>();
        let store=state.0.lock().map_err(|_| "资料库不可用")?;
        store_error(store.persist_visual(&directory,&value))?;
        let mut visual=store_error(store.visual(&row.account_id,value["locator"].as_str().ok_or("表情来源无效")?))?.ok_or("表情缓存未完成")?;
        visual["path"]=visual["preview_path"].clone();visual["name"]=json!("表情");visual["size"]=json!(0);
        visual["mime"]=json!(format!("image/{}",value["extension"].as_str().unwrap_or("gif")));
        let _=app.emit("library-updated",json!({"resources":true}));
        return Ok(visual);
    }
    let digest = format!("{:x}", Sha256::digest(format!("{id}:{child_path:?}").as_bytes()));
    let mut asset =
        collector(json!({"method":"read_asset","account_id":row.account_id,"locators":locators}))
            .await?;
    if let Some(encoded) = asset["data"].as_str() {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|_| "附件数据无效")?;
        let ext = asset["extension"].as_str().ok_or("附件类型未知")?;
        if !["jpg", "png", "gif", "heic", "wxgf"].contains(&ext) {
            return Err("附件类型不支持".into());
        }
        let path = directory.join(format!("{digest}.{ext}"));
        cache_write(&path, &bytes)?;
        asset["path"] = json!(path);
        asset.as_object_mut().unwrap().remove("data");
    }
    if let Some(encoded) = asset["preview_data"].as_str() {
        let preview = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|_| "预览数据无效")?;
        let preview_path = directory.join(format!("{digest}.preview.jpg"));
        cache_write(&preview_path, &preview)?;
        asset["preview_path"] = json!(preview_path);
        asset.as_object_mut().unwrap().remove("preview_data");
    }
    Ok(asset)
}

fn cache_write(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("缓存目录不可用")?)
        .map_err(|_| "无法创建附件缓存")?;
    temp.write_all(bytes).map_err(|_| "无法写入附件缓存")?;
    temp.as_file().sync_all().map_err(|_| "无法保存附件缓存")?;
    temp.persist(path).map_err(|_| "无法替换附件缓存")?;
    Ok(())
}

#[tauri::command]
async fn read_document(app: tauri::AppHandle, id: String, child_path: Option<Vec<usize>>) -> Result<serde_json::Value, String> {
    let asset = prepare_asset_impl(app, id, false, child_path.unwrap_or_default()).await?;
    let path = PathBuf::from(asset["path"].as_str().ok_or("原件路径不可用")?);
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
        if !["pdf", "txt", "md"].contains(&extension.as_str()) { return Err("此格式请使用系统关联程序打开".to_string()); }
        let file = std::fs::File::open(path).map_err(|_| "本机原件已移动或无法读取".to_string())?;
        let limit = if extension == "pdf" { 32 * 1024 * 1024 } else { 2 * 1024 * 1024 };
        let mut bytes = Vec::new();
        file.take(limit + 1).read_to_end(&mut bytes).map_err(|_| "读取文档失败".to_string())?;
        if bytes.len() as u64 > limit { return Err("文档较大，请使用系统程序打开原件".to_string()); }
        Ok(json!({"extension":extension,"data":base64::engine::general_purpose::STANDARD.encode(bytes)}))
    }).await.map_err(|_| "读取文档失败".to_string())?
}

#[tauri::command]
async fn reveal_original(app: tauri::AppHandle, id: String, child_path: Option<Vec<usize>>) -> Result<(), String> {
    let asset = prepare_asset_impl(app.clone(), id, false, child_path.unwrap_or_default()).await?;
    app.opener().reveal_item_in_dir(asset["path"].as_str().ok_or("原件路径不可用")?)
        .map_err(|_| "无法在文件夹中显示原件".to_string())
}

#[tauri::command]
async fn open_original(app: tauri::AppHandle, id: String, child_path: Option<Vec<usize>>) -> Result<(), String> {
    let asset = prepare_asset_impl(app.clone(), id, false, child_path.unwrap_or_default()).await?;
    let path = asset["path"].as_str().ok_or("原件路径不可用")?;
    let extension = PathBuf::from(path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if [
        "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "csv", "txt", "md", "jpg", "jpeg", "png", "gif", "heic", "mp4",
        "mp3", "wav",
    ]
    .contains(&extension.as_str())
    {
        app.opener()
            .open_path(path, None::<&str>)
            .map_err(|_| "系统未能打开原件。请确认已安装并关联相应阅读软件，或使用「在文件夹中显示」选择打开方式。".to_string())
    } else {
        app.opener()
            .reveal_item_in_dir(path)
            .map_err(|_| "无法在文件夹中显示原件".to_string())
    }
}

#[tauri::command]
async fn open_wechat() -> Result<(), String> {
    collector(json!({"method":"open_wechat"})).await?;
    Ok(())
}

#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "链接格式不正确")?;
    if !["http", "https"].contains(&parsed.scheme()) || parsed.host_str().is_none() {
        return Err("仅支持 HTTP 或 HTTPS 网页".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|_| "无法打开默认浏览器".into())
}

#[tauri::command]
async fn import_file(
    app: tauri::AppHandle,
    account_id: String,
) -> Result<Option<ImportResult>, String> {
    let dialog_app = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title("导入 LookWechat JSON 或已解密微信快照")
            .add_filter("消息文件", &["json", "db", "sqlite", "sqlite3"])
            .blocking_pick_file()
    })
    .await
    .map_err(|_| "打开文件选择窗口失败")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = selected.into_path().map_err(|_| "只能导入本地文件")?;
    let payload =
        collector(json!({"method":"import_file", "path":path, "account_id":account_id})).await?;
    let batches: Vec<RecordBatch> =
        serde_json::from_value(payload).map_err(|_| "采集结果格式错误")?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppStore>();
        let mut store = state.0.lock().map_err(|_| "数据服务暂不可用")?;
        store_error(store.ingest(&batches)).map(Some)
    })
    .await
    .map_err(|_| "导入任务异常结束")?
}

#[tauri::command]
async fn export_records(
    app: tauri::AppHandle,
    query: Query,
    format: String,
) -> Result<bool, String> {
    let query=accounts::scoped(&app,query)?;
    if !["json", "markdown"].contains(&format.as_str()) {
        return Err("不支持的导出格式".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let contents = {
            let state = app.state::<AppStore>();
            let store = state.0.lock().map_err(|_| "数据服务暂不可用")?;
            store_error(store.export(&query, &format))?
        };
        let ext = if format == "json" { "json" } else { "md" };
        let selected = app
            .dialog()
            .file()
            .set_title("导出当前筛选内容")
            .set_file_name(format!("LookWechat-export.{ext}"))
            .add_filter("导出文件", &[ext])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        let path = selected.into_path().map_err(|_| "只能导出到本地目录")?;
        let parent = path.parent().ok_or("导出目录无效")?;
        let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| "无法写入导出目录")?;
        file.write_all(contents.as_bytes())
            .map_err(|_| "写入导出文件失败")?;
        file.as_file().sync_all().map_err(|_| "保存导出文件失败")?;
        file.persist(path)
            .map_err(|_| "替换导出文件失败，请检查是否被占用")?;
        Ok(true)
    })
    .await
    .map_err(|_| "导出任务异常结束")?
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let path = app.path().app_data_dir()?;
            std::fs::create_dir_all(&path)?;
            app.manage(AppStore(Mutex::new(Store::open(
                path.join("lookwechat.sqlite3"),
            )?)));
            app.manage(MediaRuntime::default());
            app.manage(accounts::AccountRuntime::default());
            app.manage(ai::AiRuntime::open(path.join("lookwechat-ai.sqlite3"))?);
            app.manage(SyncRuntime{running:AtomicBool::new(false),status:Mutex::new(json!({"state":"checking","message":"正在连接微信","inserted":0,"scanned":0,"unavailable":0,"has_more":false})),finished:Mutex::new(None)});
            app.manage(LiveRuntime(SyncRuntime{running:AtomicBool::new(false),status:Mutex::new(json!({"state":"idle","inserted":0})),finished:Mutex::new(None)}));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            accounts::library_accounts,
            accounts::select_library_account,
            query_records,
            get_stats,
            set_saved,
            import_demo,
            probe_wechat,
            auto_sync,
            open_wechat,
            import_file,
            export_records,
            open_url,
            list_conversations,
            date_buckets,
            record_context,
            asset_sources,
            prepare_asset,
            prepare_media,
            cancel_media,
            ai::ai_settings,
            ai::ai_save_settings,
            ai::ai_test_connection,
            ai::ai_sessions,
            ai::ai_workspace,
            ai::ai_draft,
            ai::ai_save_draft,
            ai::ai_rename_session,
            ai::ai_trash_session,
            ai::ai_turns,
            ai::ai_run,
            ai::ai_cancel,
            ai::ai_record,
            ai::ai_source_page,
            ai::ai_export,
            open_original,
            read_document,
            reveal_original
        ])
        .run(tauri::generate_context!())
        .expect("LookWechat 启动失败");
}
