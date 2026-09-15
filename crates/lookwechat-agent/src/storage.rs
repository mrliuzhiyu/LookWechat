use crate::{
    runtime::RunResult,
    settings::{self, ModelSettings, SettingsInput, SettingsView},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{path::Path, time::Duration};

pub struct AgentStore(Connection);
#[derive(Serialize)]
pub struct Session {
    pub id: String,
    pub title: String,
    pub updated_at: String,
}
#[derive(Serialize)]
pub struct Turn {
    pub id: String,
    pub prompt: String,
    pub result: RunResult,
}
impl AgentStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let c = Connection::open(path).map_err(|_| "无法打开 AI 任务库")?;
        c.busy_timeout(Duration::from_secs(3))
            .map_err(|_| "无法初始化 AI 任务库")?;
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,title TEXT NOT NULL,updated_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES sessions(id),prompt TEXT NOT NULL,result TEXT NOT NULL,created_at TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS turns_session ON turns(session_id,created_at);").map_err(|_|"无法初始化 AI 任务库")?;
        Ok(Self(c))
    }
    pub fn recover(&self) -> Result<(), String> {
        self.0.execute("UPDATE turns SET result=json_set(result,'$.state','interrupted','$.error','应用已退出，任务未完成；可重新发送') WHERE json_extract(result,'$.state')='running'",[]).map_err(|_|"无法恢复 AI 任务状态")?;
        Ok(())
    }
    pub fn settings(&self) -> Result<ModelSettings, String> {
        let value: Option<String> = self
            .0
            .query_row("SELECT payload FROM settings WHERE id=1", [], |r| r.get(0))
            .optional()
            .map_err(|_| "读取模型设置失败")?;
        value
            .map(|v| serde_json::from_str(&v).map_err(|_| "模型设置格式错误".into()))
            .unwrap_or_else(|| Ok(ModelSettings::default()))
    }
    pub fn settings_view(&self) -> Result<SettingsView, String> {
        let mut settings = self.settings()?;
        let has_api_key = !settings.credential_id.is_empty();
        settings.credential_id.clear();
        Ok(SettingsView {
            settings,
            has_api_key,
        })
    }
    pub fn save_settings(&self, input: SettingsInput) -> Result<SettingsView, String> {
        let old = self.settings()?;
        let mut next = ModelSettings {
            base_url: input.base_url,
            model: input.model,
            protocol: input.protocol,
            max_steps: input.max_steps,
            max_output_tokens: input.max_output_tokens,
            credential_id: old.credential_id.clone(),
        };
        next.validate()?;
        if next.base_url != old.base_url && input.api_key.is_none() && !old.credential_id.is_empty()
        {
            return Err("更换 API 地址时请重新填写密钥，或明确清除原密钥".into());
        }
        if let Some(key) = input.api_key {
            next.credential_id = settings::store_key(key.trim())?;
        }
        let payload = serde_json::to_string(&next).map_err(|_| "模型设置格式错误")?;
        if self.0.execute("INSERT INTO settings VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",[payload]).is_err() {
            if next.credential_id!=old.credential_id {settings::remove_key(&next.credential_id);}
            return Err("保存模型设置失败".into());
        }
        if next.credential_id != old.credential_id {
            settings::remove_key(&old.credential_id);
        }
        self.settings_view()
    }
    pub fn sessions(&self, account: &str) -> Result<Vec<Session>, String> {
        let mut s=self.0.prepare("SELECT id,title,updated_at FROM sessions WHERE account_id=?1 ORDER BY updated_at DESC LIMIT 200").map_err(|_|"读取 AI 会话失败")?;
        let rows = s
            .query_map([account], |r| {
                Ok(Session {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    updated_at: r.get(2)?,
                })
            })
            .map_err(|_| "读取 AI 会话失败")?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|_| "读取 AI 会话失败".into())
    }
    pub fn check_session(&self, id: &str, account: &str) -> Result<(), String> {
        let ok: bool = self
            .0
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=?1 AND account_id=?2)",
                params![id, account],
                |r| r.get(0),
            )
            .map_err(|_| "读取 AI 会话失败")?;
        if ok {
            Ok(())
        } else {
            Err("此 AI 会话不属于当前微信账号".into())
        }
    }
    pub fn turns(&self, session: &str, account: &str) -> Result<Vec<Turn>, String> {
        self.check_session(session, account)?;
        let mut s=self.0.prepare("SELECT id,prompt,result FROM (SELECT rowid,id,prompt,result FROM turns WHERE session_id=?1 ORDER BY rowid DESC LIMIT 100) ORDER BY rowid ASC").map_err(|_|"读取任务失败")?;
        let rows = s
            .query_map([session], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .map_err(|_| "读取任务失败")?;
        rows.map(|row| {
            let (id, prompt, data) = row.map_err(|_| "读取任务失败")?;
            Ok(Turn {
                id,
                prompt,
                result: serde_json::from_str(&data).map_err(|_| "任务格式错误")?,
            })
        })
        .collect()
    }
    pub fn begin(
        &mut self,
        run: &str,
        session: Option<&str>,
        account: &str,
        prompt: &str,
    ) -> Result<String, String> {
        let id = session
            .map(String::from)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        if session.is_some() {
            self.check_session(&id, account)?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        let payload = serde_json::to_string(&RunResult::running()).map_err(|_| "任务格式错误")?;
        let tx = self.0.transaction().map_err(|_| "无法开始任务")?;
        if session.is_none() {
            tx.execute(
                "INSERT INTO sessions VALUES(?1,?2,?3,?4)",
                params![
                    id,
                    account,
                    prompt.chars().take(36).collect::<String>(),
                    now
                ],
            )
            .map_err(|_| "无法保存会话")?;
        }
        tx.execute(
            "INSERT INTO turns VALUES(?1,?2,?3,?4,?5)",
            params![run, id, prompt, payload, now],
        )
        .map_err(|_| "任务编号重复或无法保存")?;
        tx.execute(
            "UPDATE sessions SET updated_at=?2 WHERE id=?1",
            params![id, now],
        )
        .map_err(|_| "无法保存会话")?;
        tx.commit().map_err(|_| "无法保存任务")?;
        Ok(id)
    }
    pub fn finish(&self, run: &str, result: &RunResult) -> Result<(), String> {
        let data = serde_json::to_string(result).map_err(|_| "任务格式错误")?;
        self.0
            .execute("UPDATE turns SET result=?2 WHERE id=?1", params![run, data])
            .map_err(|_| "保存任务结果失败")?;
        Ok(())
    }
    pub fn artifact(
        &self,
        session: &str,
        run: &str,
        artifact: &str,
        account: &str,
    ) -> Result<crate::runtime::Artifact, String> {
        self.turns(session, account)?
            .into_iter()
            .find(|t| t.id == run)
            .and_then(|t| t.result.artifacts.into_iter().find(|a| a.id == artifact))
            .ok_or("找不到此任务文件".into())
    }
}
