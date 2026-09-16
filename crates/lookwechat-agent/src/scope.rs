use chrono::{DateTime, SecondsFormat, Utc};
use lookwechat_core::Record;
use serde::{Deserialize, Serialize};

/// Host-selected boundaries. Model arguments may narrow, but never widen, them.
#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct QueryScope {
    pub conversation_id: String,
    pub date_from: String,
    pub date_until: String,
}
fn canonical(value: &str) -> Result<String, String> {
    if value.is_empty() { return Ok(String::new()); }
    DateTime::parse_from_rfc3339(value).map(|v| v.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true))
        .map_err(|_| "日期范围无效，请重新选择日期".into())
}
impl QueryScope {
    pub fn validate(&mut self) -> Result<(), String> {
        if self.conversation_id.len() > 256 || self.conversation_id.chars().any(char::is_control) { return Err("会话范围无效".into()); }
        self.date_from = canonical(&self.date_from)?;
        self.date_until = canonical(&self.date_until)?;
        if !self.date_from.is_empty() && !self.date_until.is_empty() && self.date_from >= self.date_until { return Err("结束日期不能早于开始日期".into()); }
        Ok(())
    }
    pub fn active(&self) -> bool { !self.conversation_id.is_empty() || !self.date_from.is_empty() || !self.date_until.is_empty() }
    pub fn intersect(&self, conversation: &mut String, from: &mut String, until: &mut String) -> Result<(), String> {
        if !self.conversation_id.is_empty() {
            if !conversation.is_empty() && *conversation != self.conversation_id { return Err("所选范围仅包含指定会话，请在此范围内检索".into()); }
            *conversation = self.conversation_id.clone();
        }
        *from = canonical(from)?; *until = canonical(until)?;
        if self.date_from > *from { *from = self.date_from.clone(); }
        if !self.date_until.is_empty() && (until.is_empty() || self.date_until < *until) { *until = self.date_until.clone(); }
        if !from.is_empty() && !until.is_empty() && from >= until { return Err("查询日期与所选范围没有交集".into()); }
        Ok(())
    }
    pub fn contains(&self, row: &Record) -> bool {
        if !self.conversation_id.is_empty() && row.record.conversation_id != self.conversation_id { return false; }
        if self.date_from.is_empty() && self.date_until.is_empty() { return true; }
        if row.record.details["timestamp_known"] == false { return false; }
        let Ok(time) = canonical(&row.record.occurred_at) else { return false; };
        (self.date_from.is_empty() || time >= self.date_from) && (self.date_until.is_empty() || time < self.date_until)
    }
}
