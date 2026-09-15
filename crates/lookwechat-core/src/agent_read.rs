//! Account-scoped, paginated agent reads. Never migrate or write via this connection.
use super::*;

impl Store {
    /// A live identity takes precedence. Offline reads require exactly one imported account.
    /// This reads application records only, never historical WeChat directories.
    pub fn agent_account(&self, live: Option<&str>) -> Result<String> {
        if let Some(account) = live.filter(|s| !s.is_empty()) {
            let exists: bool = self.connection.query_row(
                "SELECT EXISTS(SELECT 1 FROM record_index WHERE source='wechat' AND account_id=?1)",
                [account], |r| r.get(0))?;
            return if exists { Ok(account.into()) } else {
                Err(Error::Invalid("当前登录账号尚无已导入记录，请等待自动导入".into()))
            };
        }
        let mut statement = self.connection.prepare(
            "SELECT DISTINCT account_id FROM record_index WHERE source='wechat' AND account_id<>'' LIMIT 2")?;
        let accounts = statement.query_map([], |r| r.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        match accounts.as_slice() {
            [account] => Ok(account.clone()),
            [] => Err(Error::Invalid("本机尚无已导入的微信记录，请先登录微信完成导入".into())),
            _ => Err(Error::Invalid("本机有多个账号的历史数据，请登录要查询的微信账号以确定范围".into())),
        }
    }

    pub fn open_read_only(path: impl AsRef<Path>) -> Result<Self> {
        let connection =
            Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        connection.busy_timeout(Duration::from_secs(3))?;
        connection.execute_batch("PRAGMA query_only=ON;")?;
        let version: u32 = connection.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version != 7 {
            return Err(Error::Invalid(
                "资料库尚未完成升级，请等待桌面初始化".into(),
            ));
        }
        Ok(Self { connection })
    }

    /// Filter by account BEFORE grouping/pagination. The UI's 2000-row cap is not used.
    pub fn agent_conversations(
        &self,
        account: &str,
        text: &str,
        offset: u32,
    ) -> Result<serde_json::Value> {
        if account.is_empty() || text.chars().count() > 200 || offset > 100_000 {
            return Err(Error::Invalid("会话查询范围无效".into()));
        }
        let mut statement = self.connection.prepare(
            "WITH groups AS (SELECT conversation_id, max(occurred_at) AS latest, count(*) AS n
             FROM record_index WHERE source='wechat' AND account_id=?1 AND origin='chat' GROUP BY conversation_id)
             SELECT g.conversation_id,coalesce(nullif(p.remark,''),nullif(p.name,''),r.conversation_name),g.n,g.latest,coalesce(p.category,'unknown')
             FROM groups g JOIN record_index r ON r.id=(SELECT id FROM record_index WHERE source='wechat' AND account_id=?1 AND conversation_id=g.conversation_id AND origin='chat' ORDER BY occurred_at DESC,id ASC LIMIT 1)
             LEFT JOIN profiles p ON p.account_id=?1 AND p.username=g.conversation_id
             WHERE ?2='' OR instr(lower(coalesce(p.remark,'')||' '||coalesce(p.name,'')||' '||r.conversation_name||' '||g.conversation_id),lower(?2))>0
             ORDER BY g.latest DESC,g.conversation_id ASC LIMIT 51 OFFSET ?3")?;
        let mut rows = statement.query_map(params![account, text, offset], |r| Ok(serde_json::json!({
            "conversation_id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,
            "count":r.get::<_,u64>(2)?,"last_at":r.get::<_,String>(3)?,"category":r.get::<_,String>(4)?
        })))?.collect::<std::result::Result<Vec<_>,_>>()?;
        let more = rows.len() > 50;
        rows.truncate(50);
        Ok(
            serde_json::json!({"conversations":rows,"has_more":more,"next_offset":if more {Some(offset+50)} else {None},"scope":"当前账号已导入会话"}),
        )
    }
}
