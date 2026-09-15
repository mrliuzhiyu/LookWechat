use crate::{Error,Result,Store};
use base64::Engine;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{io::Write,path::Path};

impl Store {
    pub fn persist_audio(&self,directory:&Path,event:&Value)->Result<()> {
        let id=event["record_id"].as_str().ok_or_else(||Error::Invalid("语音身份缺失".into()))?;
        let row=self.get_record(id)?;
        if row.source!="wechat" || row.record.kind!="audio" || event["account_id"]!=row.account_id {
            return Err(Error::Invalid("语音账号或消息身份不匹配".into()));
        }
        let bytes=base64::engine::general_purpose::STANDARD.decode(event["data"].as_str().unwrap_or("")).map_err(|_|Error::Invalid("语音数据无效".into()))?;
        if bytes.len()<44 || bytes.len()>12_000_000 || &bytes[..4]!=b"RIFF" || &bytes[8..12]!=b"WAVE" || event["extension"]!="wav" {
            return Err(Error::Invalid("语音缓存格式无效".into()));
        }
        let key=format!("media-v1-{:x}",Sha256::digest(format!("{id}:[]").as_bytes()));
        let path=directory.join(format!("{key}.wav"));
        let mut meta=event.clone();meta.as_object_mut().unwrap().remove("data");
        meta.as_object_mut().unwrap().remove("record_id");meta.as_object_mut().unwrap().remove("account_id");
        meta["size"]=json!(bytes.len());meta["path"]=json!(path);meta["name"]=json!("语音");
        let write=|path:&Path,data:&[u8]|->Result<()>{
            std::fs::create_dir_all(directory).map_err(|_|Error::Invalid("语音缓存目录不可写".into()))?;
            let mut file=tempfile::NamedTempFile::new_in(directory).map_err(|_|Error::Invalid("语音缓存不可写".into()))?;
            file.write_all(data).map_err(|_|Error::Invalid("语音缓存写入失败".into()))?;
            file.as_file().sync_all().map_err(|_|Error::Invalid("语音缓存保存失败".into()))?;
            file.persist(path).map_err(|_|Error::Invalid("语音缓存替换失败".into()))?;Ok(())
        };
        write(&path,&bytes)?;
        write(&directory.join(format!("{key}.json")),&serde_json::to_vec(&meta)?)
    }
}
