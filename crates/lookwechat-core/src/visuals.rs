use crate::{validate_string, Error, Record, Result, Store};
use base64::Engine;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, io::Write, path::Path};

pub fn visual_key(account: &str, locator: &str) -> String {
    format!(
        "{:x}",
        Sha256::digest(format!("{account}\0{locator}").as_bytes())
    )
}
impl Store {
    pub fn ingest_profiles(&mut self, value: &Value) -> Result<usize> {
        let account = value["account_id"]
            .as_str()
            .ok_or_else(|| Error::Invalid("头像账号无效".into()))?;
        validate_string(account, "头像账号", 256, true)?;
        let rows = value["profiles"]
            .as_array()
            .ok_or_else(|| Error::Invalid("联系人格式无效".into()))?;
        if rows.len() > 200 {
            return Err(Error::Invalid("联系人批次过大".into()));
        }
        let tx = self.connection.transaction()?;
        for row in rows {
            let username = row["username"].as_str().unwrap_or("");
            let name = row["name"].as_str().unwrap_or("");
            let category = row["category"].as_str().unwrap_or("unknown");
            let avatar = row["avatar_key"].as_str().unwrap_or("");
            validate_string(username, "联系人", 256, true)?;
            validate_string(name, "联系人名称", 256, false)?;
            if let Some(room) = row["room_id"].as_str() {
                validate_string(room, "群聊", 256, true)?;
                if !room.ends_with("@chatroom") {return Err(Error::Invalid("群聊来源无效".into()));}
                tx.execute("INSERT INTO room_members VALUES(?1,?2,?3,?4) ON CONFLICT(account_id,room_id,username) DO UPDATE SET name=excluded.name WHERE room_members.name!=excluded.name",params![account,room,username,name])?;
                continue;
            }
            let remark = row["remark"].as_str().unwrap_or("");
            validate_string(remark, "备注", 256, false)?;
            if !["private", "group", "official", "system", "unknown"].contains(&category)
                || avatar != visual_key(account, &format!("avatar/{username}"))
            {
                return Err(Error::Invalid("联系人来源无效".into()));
            }
            tx.execute("INSERT INTO profiles(account_id,username,name,category,avatar_key,remark) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(account_id,username) DO UPDATE SET name=excluded.name,category=excluded.category,avatar_key=excluded.avatar_key,remark=excluded.remark WHERE profiles.name!=excluded.name OR profiles.category!=excluded.category OR profiles.avatar_key!=excluded.avatar_key OR profiles.remark!=excluded.remark",params![account,username,name,category,avatar,remark])?;
        }
        tx.commit()?;
        Ok(rows.len())
    }
    pub fn visual_manifest(&self) -> Result<BTreeMap<String, String>> {
        let mut stmt = self
            .connection
            .prepare("SELECT key,signature,payload FROM visuals WHERE status='ready' OR json_extract(payload,'$.failure_kind') IN ('unrecognized_cache','sticker_source')")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        let mut manifest = BTreeMap::new();
        for row in rows {
            let (key, signature, payload) = row?;
            let v: Value = serde_json::from_str(&payload)?;
            if v["failure_kind"] == "sticker_source" {
                if let Some(until) = v["retry_after"].as_u64() {
                    manifest.insert(key, format!("retry-until:{until}"));
                }
                continue;
            }
            if v["failure_kind"] == "unrecognized_cache" {
                manifest.insert(key, format!("unrecognized-v1:{signature}"));
                continue;
            }
            if ["preview_path", "thumb_path"]
                .iter()
                .all(|field| v[*field].as_str().is_some_and(|p| Path::new(p).is_file()))
            {
                manifest.insert(key, signature);
            }
        }
        Ok(manifest)
    }
    pub fn visual_targets(&self) -> Result<Vec<String>> {
        let mut stmt=self.connection.prepare("SELECT DISTINCT conversation_id FROM records WHERE source='wechat' UNION SELECT DISTINCT json_extract(payload,'$.details.raw._sender') FROM records WHERE source='wechat'")?;
        let rows = stmt
            .query_map([], |r| r.get::<_, Option<String>>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect())
    }
    pub fn persist_visual(&self, directory: &Path, value: &Value) -> Result<()> {
        let invalid = || Error::Invalid("图片资源格式无效".into());
        let key = value["key"].as_str().ok_or_else(invalid)?;
        let account = value["account_id"].as_str().ok_or_else(invalid)?;
        let locator = value["locator"].as_str().ok_or_else(invalid)?;
        let signature = value["signature"].as_str().ok_or_else(invalid)?;
        let status = value["status"].as_str().ok_or_else(invalid)?;
        validate_string(account, "图片账号", 256, true)?;
        validate_string(locator, "图片定位", 2048, true)?;
        validate_string(signature, "图片版本", 128, true)?;
        if key != visual_key(account, locator) || !["ready", "unavailable"].contains(&status) {
            return Err(invalid());
        }
        let mut metadata = value.clone();
        if status == "ready" {
            let extension = value["extension"].as_str().ok_or_else(invalid)?;
            if !["jpg", "png", "gif", "webp"].contains(&extension) {
                return Err(invalid());
            }
            std::fs::create_dir_all(directory)
                .map_err(|_| Error::Invalid("无法创建图片缓存".into()))?;
            for (field, suffix, target) in [
                ("data", extension, "preview_path"),
                ("thumb_data", "thumb.webp", "thumb_path"),
            ] {
                let encoded = value[field].as_str().ok_or_else(invalid)?;
                if encoded.len() > 20_000_000 {
                    return Err(invalid());
                }
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(encoded)
                    .map_err(|_| invalid())?;
                let valid = bytes.starts_with(b"\xff\xd8\xff")
                    || bytes.starts_with(b"\x89PNG")
                    || bytes.starts_with(b"GIF8")
                    || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"));
                if !valid {
                    return Err(invalid());
                }
                let path = directory.join(format!("{key}.{suffix}"));
                let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|_| invalid())?;
                temp.write_all(&bytes).map_err(|_| invalid())?;
                temp.as_file().sync_all().map_err(|_| invalid())?;
                temp.persist(&path).map_err(|_| invalid())?;
                metadata[target] = json!(path);
                metadata.as_object_mut().ok_or_else(invalid)?.remove(field);
            }
        }
        self.connection.execute("INSERT INTO visuals VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(key) DO UPDATE SET signature=excluded.signature,status=excluded.status,payload=excluded.payload",params![key,account,locator,signature,status,serde_json::to_string(&metadata)?])?;
        Ok(())
    }
    pub fn visual(&self, account: &str, locator: &str) -> Result<Option<Value>> {
        let value: Option<String> = self
            .connection
            .query_row(
                "SELECT payload FROM visuals WHERE key=?1 AND account_id=?2",
                params![visual_key(account, locator), account],
                |r| r.get(0),
            )
            .optional()?;
        value
            .map(|v| serde_json::from_str(&v).map_err(Error::from))
            .transpose()
    }
    pub fn profile(&self, account: &str, username: &str) -> Result<Value> {
        let row: Option<(String, String, String)> = self
            .connection
            .query_row(
                "SELECT name,category,avatar_key FROM profiles WHERE account_id=?1 AND username=?2",
                params![account, username],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (name, category, _) = row.unwrap_or_else(|| {
            (
                username.into(),
                if username.ends_with("@chatroom") {
                    "group"
                } else if username.starts_with("gh_") {
                    "official"
                } else {
                    "unknown"
                }
                .into(),
                String::new(),
            )
        });
        let avatar = self.visual(account, &format!("avatar/{username}"))?;
        Ok(
            json!({"name":name,"category":category,"avatar_path":avatar.and_then(|a|a["preview_path"].as_str().map(String::from))}),
        )
    }
    pub fn decorate(&self, row: &mut Record) -> Result<()> {
        if row.source != "wechat" {
            return Ok(());
        }
        if !row.record.details.is_object() {
            row.record.details = json!({});
        }
        let profile = self.profile(&row.account_id, &row.record.conversation_id)?;
        row.record.details["avatar_path"] = profile["avatar_path"].clone();
        row.record.details["category"] = profile["category"].clone();
        if let Some(name) = profile["name"].as_str() {
            if name != row.record.conversation_id {
                row.record.conversation_name = name.into();
            }
        }
        let sender = row.record.details["sender_id"]
            .as_str()
            .filter(|value| !value.is_empty())
            .or_else(|| row.record.details["raw"]["_sender"].as_str())
            .unwrap_or("")
            .to_string();
        if !sender.is_empty() {
            row.record.text = crate::message_display::group_body(&row.record.text, &row.record.conversation_id, &sender).to_string();
            if row.record.title == format!("{sender}:") {
                row.record.title = row.record.text.lines().next().unwrap_or("").chars().take(512).collect();
            }
            let p = self.profile(&row.account_id, &sender)?;
            row.record.details["sender_avatar_path"] = p["avatar_path"].clone();
            row.record.details["sender"] = p["name"].clone();
            if row.record.conversation_id.ends_with("@chatroom") {
                let name: Option<String> = self.connection.query_row("SELECT COALESCE(NULLIF(p.remark,''),NULLIF(m.name,'')) FROM room_members m LEFT JOIN profiles p ON p.account_id=m.account_id AND p.username=m.username WHERE m.account_id=?1 AND m.room_id=?2 AND m.username=?3",params![row.account_id,row.record.conversation_id,sender],|r|r.get(0)).optional()?.flatten();
                if let Some(name) = name {row.record.details["sender"] = json!(name);}
            }
        }
        let mut previews = Vec::new();
        if let Some(md5) = row.record.details["sticker_md5"].as_str().filter(|s| s.len()==32 && s.bytes().all(|b| b.is_ascii_hexdigit())) {
            if let Some(visual) = self.visual(&row.account_id, &format!("sticker/{}",md5.to_ascii_lowercase()))? {
                previews.push(visual);
            }
        }
        if let Some(items) = row.record.details["attachments"].as_array() {
            for item in items {
                if let Some(locator) = item["locator"].as_str() {
                    if let Some(v) = self.visual(&row.account_id, locator)? {
                        previews.push(v);
                    }
                }
            }
        }
        if let Some(covers) = row.record.details["video_covers"].as_array() {
            for locator in covers.iter().filter_map(|v|v.as_str()) {
                if let Some(visual) = self.visual(&row.account_id,locator)? {previews.push(visual);}
            }
        }
        row.record.details["visuals"] = json!(previews);
        Ok(())
    }
}
