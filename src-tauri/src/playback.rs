use super::*;
use std::{collections::HashMap, sync::Arc};

pub struct MediaRuntime {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    busy: AtomicBool,
}
impl Default for MediaRuntime {
    fn default() -> Self { Self { jobs: Mutex::new(HashMap::new()), busy: AtomicBool::new(false) } }
}

#[tauri::command]
pub fn cancel_media(app: tauri::AppHandle, token: String) {
    if let Ok(jobs)=app.state::<MediaRuntime>().jobs.lock() {
        if let Some(cancel)=jobs.get(&token) { cancel.store(true,Ordering::SeqCst); }
    }
}

#[tauri::command]
pub async fn prepare_media(app: tauri::AppHandle, id: String, token: String, child_path:Option<Vec<usize>>,refresh:Option<bool>) -> Result<Value,String> {
    if token.len()>128 || token.is_empty() {return Err("播放请求无效".into());}
    let row=store_error(app.state::<AppStore>().0.lock().map_err(|_|"资料库不可用")?.get_record(&id))?;
    let child_path=child_path.unwrap_or_default();
    let row=child_record(row,&child_path)?;
    if row.source!="wechat" || !["video","audio"].contains(&row.record.kind.as_str()) {return Err("此记录没有可播放媒体".into());}
    let directory=app.path().app_data_dir().map_err(|_|"缓存目录不可用")?.join("assets");
    std::fs::create_dir_all(&directory).map_err(|_|"无法创建媒体缓存")?;
    // Key includes account-scoped record identity and playback implementation version.
    let key=format!("media-v1-{:x}",Sha256::digest(format!("{id}:{child_path:?}").as_bytes()));
    let manifest=directory.join(format!("{key}.json"));
    if let Ok(data)=if refresh.unwrap_or(false) {Err(std::io::Error::from(std::io::ErrorKind::NotFound))} else {std::fs::read(&manifest)} {
        if let Ok(mut meta)=serde_json::from_slice::<Value>(&data) {
            let ext=meta["extension"].as_str().unwrap_or("");
            if ["mp4","wav"].contains(&ext) {
                let path=directory.join(format!("{key}.{ext}"));
                if std::fs::metadata(&path).is_ok_and(|m|m.len()>0 && Some(m.len())==meta["size"].as_u64()) {
                    meta["path"]=json!(path);return Ok(meta);
                }
            }
        }
    }
    let runtime=app.state::<MediaRuntime>();
    if runtime.busy.swap(true,Ordering::SeqCst) {return Err("上一条媒体正在结束，请稍后重试".into());}
    let cancel=Arc::new(AtomicBool::new(false));
    runtime.jobs.lock().map_err(|_|"播放状态不可用")?.insert(token.clone(),cancel.clone());
    let request=json!({"protocol_version":2,"id":token,"method":"prepare_media","account_id":row.account_id,
        "conversation_id":row.record.conversation_id,"kind":row.record.kind,
        "raw":row.record.details["raw"],"locators":row.record.details["attachments"].as_array().map(|a|a.iter().filter_map(|v|v["locator"].as_str()).collect::<Vec<_>>()).unwrap_or_default()});
    let result=receive(&app,&directory,&key,&token,request,cancel).await;
    if let Ok(mut jobs)=runtime.jobs.lock() {jobs.remove(&token);}
    runtime.busy.store(false,Ordering::SeqCst);
    result
}

async fn receive(app:&tauri::AppHandle,directory:&std::path::Path,key:&str,token:&str,request:Value,cancel:Arc<AtomicBool>) -> Result<Value,String> {
    let bytes=serde_json::to_vec(&request).map_err(|_|"播放请求无效")?;
    if bytes.len()>2_000_000 {return Err("消息来源超过播放请求上限".into());}
    let mut child=collector_command()?.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true).spawn().map_err(|_|"无法启动媒体读取")?;
    let mut stdin=child.stdin.take().ok_or("媒体通道不可用")?;
    stdin.write_all(&bytes).await.map_err(|_|"无法发送媒体请求")?;
    stdin.write_all(b"\n").await.map_err(|_|"无法发送媒体请求")?;
    let mut reader=BufReader::new(child.stdout.take().ok_or("媒体通道不可用")?);
    let mut temp=tempfile::NamedTempFile::new_in(directory).map_err(|_|"无法创建播放缓存")?;
    let mut digest=Sha256::new();let mut size=0_u64;let mut seq=0_u64;
    let mut metadata:Option<Value>=None;
    let started=Instant::now();let mut last=Instant::now();let mut line=Vec::new();
    loop {
        if cancel.load(Ordering::SeqCst) {return Err("已取消播放准备".into());}
        if last.elapsed()>Duration::from_secs(180) || started.elapsed()>Duration::from_secs(1250) {return Err("媒体准备超时，可稍后重试".into());}
        // fill_buf/consume are cancellation safe; partial lines survive cancellation checks.
        tokio::select! {
            _=tokio::time::sleep(Duration::from_millis(100))=>continue,
            chunk=reader.fill_buf()=>{
                let chunk=chunk.map_err(|_|"媒体读取中断")?;
                if chunk.is_empty(){return Err("媒体未完整返回，请重试".into());}
                let take=chunk.iter().position(|b|*b==b'\n').map(|i|i+1).unwrap_or(chunk.len());
                if line.len()+take>2_000_000 {return Err("媒体数据块超过上限".into());}
                line.extend_from_slice(&chunk[..take]);reader.consume(take);
                if line.last()!=Some(&b'\n'){continue;}
            }
        }
        let event:Value=serde_json::from_slice(&line).map_err(|_|"媒体数据格式错误")?;line.clear();last=Instant::now();seq+=1;
        if event["protocol_version"]!=2 || event["id"]!=token || event["seq"]!=seq {return Err("媒体协议校验失败".into());}
        let value=&event["result"];
        match event["event"].as_str() {
            Some("status")=>{let _=app.emit("media-progress",json!({"token":token,"message":value["message"]}));continue;},
            Some("error")=>return Err(value["message"].as_str().unwrap_or("媒体恢复失败").into()),
            Some("media_start")=>{
                if metadata.is_some() || !["mp4","wav"].contains(&value["extension"].as_str().unwrap_or("")){return Err("媒体类型无效".into());}
                let mut meta=value.clone();
                if let Some(encoded)=meta["poster_data"].as_str() {
                    let poster=base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|_|"封面无效")?;
                    if poster.len()>1_000_000 || !poster.starts_with(&[255,216,255]) {return Err("封面格式无效".into());}
                    let path=directory.join(format!("{key}.poster.jpg"));cache_write(&path,&poster)?;
                    meta["preview_path"]=json!(path);
                }
                meta.as_object_mut().ok_or("媒体信息无效")?.remove("poster_data");metadata=Some(meta);
            },
            Some("media_chunk")=>{
                if metadata.is_none(){return Err("缺少媒体信息".into());}
                let data=base64::engine::general_purpose::STANDARD.decode(value["data"].as_str().ok_or("媒体数据缺失")?).map_err(|_|"媒体数据无效")?;
                size+=data.len() as u64;
                if data.is_empty() || data.len()>524288 || size>2_000_000_000 {return Err("媒体大小无效".into());}
                temp.write_all(&data).map_err(|_|"媒体缓存写入失败")?;digest.update(&data);
            },
            Some("end")=>{
                if size==0 || value["size"]!=size || value["sha256"]!=format!("{:x}",digest.finalize()) {return Err("媒体完整性校验失败".into());}
                let mut meta=metadata.ok_or("缺少媒体信息")?;
                stdin.shutdown().await.map_err(|_|"媒体通道未关闭")?;
                let status=tokio::time::timeout(Duration::from_secs(10),child.wait()).await.map_err(|_|"媒体进程未结束")?.map_err(|_|"媒体进程异常")?;
                if !status.success(){return Err("媒体恢复未完成".into());}
                let ext=meta["extension"].as_str().ok_or("媒体类型缺失")?.to_owned();
                let path=directory.join(format!("{key}.{ext}"));
                temp.as_file().sync_all().map_err(|_|"媒体保存失败")?;
                temp.persist(&path).map_err(|_|"媒体缓存替换失败")?;
                meta["path"]=json!(path);meta["size"]=json!(size);meta["name"]=json!(if ext=="mp4" {"视频"} else {"语音"});
                cache_write(&directory.join(format!("{key}.json")),&serde_json::to_vec(&meta).map_err(|_|"媒体信息无效")?)?;
                return Ok(meta);
            },
            _=>return Err("媒体事件无效".into()),
        }
        stdin.write_all(format!("{}\n",json!({"protocol_version":2,"id":token,"seq":seq,"ok":true})).as_bytes()).await.map_err(|_|"媒体确认失败")?;
    }
}
