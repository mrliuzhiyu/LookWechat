use serde::{Deserialize, Serialize};
use url::Url;

#[derive(Clone, Serialize, Deserialize)]
pub struct ModelSettings {
    pub base_url: String,
    pub model: String,
    pub protocol: String,
    pub max_steps: usize,
    pub max_output_tokens: u64,
    #[serde(default)]
    pub credential_id: String,
}
impl Default for ModelSettings {
    fn default() -> Self {
        Self {
            base_url: "https://api.openai.com/v1".into(),
            model: String::new(),
            protocol: "chat_completions".into(),
            max_steps: 12,
            max_output_tokens: 4096,
            credential_id: String::new(),
        }
    }
}
#[derive(Deserialize)]
pub struct SettingsInput {
    pub base_url: String,
    pub model: String,
    pub protocol: String,
    pub max_steps: usize,
    pub max_output_tokens: u64,
    /// None preserves the existing key ONLY for the same endpoint. Empty removes it.
    pub api_key: Option<String>,
}
#[derive(Serialize)]
pub struct SettingsView {
    #[serde(flatten)]
    pub settings: ModelSettings,
    pub has_api_key: bool,
}
impl ModelSettings {
    pub fn validate(&mut self) -> Result<(), String> {
        let mut url = Url::parse(self.base_url.trim()).map_err(|_| "API 地址无效")?;
        let local = url
            .host_str()
            .is_some_and(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]"));
        if !(url.scheme() == "https" || (url.scheme() == "http" && local))
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(
                "API 地址须为 HTTPS；本机 localhost 可使用 HTTP，地址不可含密钥或查询参数".into(),
            );
        }
        let path = url.path().trim_end_matches('/').to_string();
        if path.ends_with("/chat/completions") || path.ends_with("/responses") {
            return Err(
                "请填写 API 基础地址（例如 /v1），不要包含 /chat/completions 或 /responses".into(),
            );
        }
        url.set_path(&path);
        self.base_url = url.to_string().trim_end_matches('/').into();
        self.model = self.model.trim().into();
        if self.model.is_empty()
            || self.model.len() > 200
            || self.model.chars().any(char::is_control)
        {
            return Err("请填写有效模型名称".into());
        }
        if !["chat_completions", "responses"].contains(&self.protocol.as_str()) {
            return Err("不支持的模型协议".into());
        }
        if !(2..=30).contains(&self.max_steps) || !(256..=16384).contains(&self.max_output_tokens) {
            return Err("执行步数须为 2–30，输出长度须为 256–16384 tokens".into());
        }
        Ok(())
    }
    pub fn api_key(&self) -> Result<String, String> {
        if self.credential_id.is_empty() {
            return Ok(String::new());
        }
        entry(&self.credential_id)?
            .get_password()
            .map_err(|_| "无法读取系统凭据，请在设置中重新保存 API Key".into())
    }
}
fn entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("local.lookwechat.model", id).map_err(|_| "系统凭据服务不可用".into())
}
pub fn store_key(key: &str) -> Result<String, String> {
    if key.len() > 8192 || key.chars().any(char::is_control) {
        return Err("API Key 格式无效".into());
    }
    if key.is_empty() {
        return Ok(String::new());
    }
    let id = uuid::Uuid::new_v4().to_string();
    entry(&id)?
        .set_password(key)
        .map_err(|_| "保存系统凭据失败；密钥未写入配置文件".to_string())?;
    Ok(id)
}
pub fn remove_key(id: &str) {
    if !id.is_empty() {
        if let Ok(entry) = entry(id) {
            let _ = entry.delete_credential();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoint_boundary() {
        for base in [
            "https://example.com/v1/",
            "http://127.0.0.1:11434/v1",
            "http://[::1]:1234/v1",
        ] {
            let mut config = ModelSettings {
                base_url: base.into(),
                model: "authored-model".into(),
                ..Default::default()
            };
            assert!(config.validate().is_ok());
        }
        for base in [
            "http://example.com/v1",
            "https://example.com/v1?api_key=secret",
            "https://user:secret@example.com/v1",
            "file:///tmp",
            "https://example.com/v1/chat/completions",
        ] {
            let mut config = ModelSettings {
                base_url: base.into(),
                model: "authored-model".into(),
                ..Default::default()
            };
            assert!(config.validate().is_err());
        }
    }
}
