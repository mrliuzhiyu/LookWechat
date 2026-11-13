use super::*;

#[derive(Clone, Debug, Serialize)]
pub struct LibraryAccount {
    pub account_id: String,
    pub name: String,
    pub avatar_path: Option<String>,
    pub records: u64,
}

impl Store {
    /// Only enumerate committed application records, never historical source directories.
    pub fn library_accounts(&self) -> Result<Vec<LibraryAccount>> {
        let mut stmt = self.connection.prepare("SELECT account_id,count(*) FROM record_index WHERE source='wechat' AND account_id<>'' GROUP BY account_id ORDER BY account_id")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_,String>(0)?,r.get::<_,u64>(1)?)))?
            .collect::<std::result::Result<Vec<_>,_>>()?;
        rows.into_iter().map(|(account_id,records)| self.library_account(&account_id,records)).collect()
    }

    pub fn library_account(&self, account_id: &str, records: u64) -> Result<LibraryAccount> {
        let mut profile = self.profile(account_id, account_id)?;
        // WeChat appends a four-character directory suffix. Prefer an exact profile;
        // only use the unsuffixed identity when that profile actually exists.
        if profile["name"].as_str()==Some(account_id) && profile["avatar_path"].is_null() {
            if let Some((username,suffix))=account_id.rsplit_once('_') {
                if suffix.len()==4 && suffix.bytes().all(|c| c.is_ascii_alphanumeric()) {
                    let exists:bool=self.connection.query_row("SELECT EXISTS(SELECT 1 FROM profiles WHERE account_id=?1 AND username=?2)",params![account_id,username],|r|r.get(0))?;
                    if exists { profile=self.profile(account_id,username)?; }
                }
            }
        }
        Ok(LibraryAccount {account_id:account_id.into(), name:profile["name"].as_str().unwrap_or(account_id).into(), avatar_path:profile["avatar_path"].as_str().map(String::from),records})
    }

    pub fn account_stats(&self, account: &str) -> Result<Stats> {
        Ok(self.connection.query_row("SELECT count(*),coalesce(sum(saved),0) FROM record_index WHERE source='wechat' AND account_id=?1",[account],|r| {
            let total=r.get(0)?; Ok(Stats {total,saved:r.get(1)?,wechat:total,demo:0})
        })?)
    }
}
