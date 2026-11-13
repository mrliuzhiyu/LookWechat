//! Host-independent local record store. No Tauri, network, WeChat process or UI dependency.
mod visuals;
mod audio;
mod message_display;
mod agent_read;
mod accounts;
pub use accounts::LibraryAccount;
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path, time::Duration};
pub use visuals::visual_key;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("数据库操作失败：{0}")]
    Database(#[from] rusqlite::Error),
    #[error("记录格式错误：{0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Invalid(String),
}
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecordInput {
    pub source_id: String,
    pub conversation_id: String,
    pub conversation_name: String,
    pub kind: String,
    pub title: String,
    pub text: String,
    pub occurred_at: String,
    #[serde(default)]
    pub url: Option<String>,
    /// Only used to restore annotations on first insert. Re-import cannot overwrite local edits.
    #[serde(default)]
    pub saved: bool,
    /// Optional v1 extension: origin, sender, lossless raw row and attachment locators.
    #[serde(default)]
    pub details: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecordBatch {
    pub schema_version: u32,
    pub source: String,
    pub account_id: String,
    pub stream_id: String,
    #[serde(default)]
    pub cursor: Option<i64>,
    pub records: Vec<RecordInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Record {
    pub id: String,
    pub source: String,
    pub account_id: String,
    pub stream_id: String,
    pub saved: bool,
    pub record: RecordInput,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Query {
    pub text: String,
    pub kind: String,
    pub source: String,
    pub saved_only: bool,
    pub offset: u32,
    pub limit: u32,
    pub view: String,
    pub category: String,
    pub origin: String,
    pub account_id: String,
    pub conversation_id: String,
    pub date_from: String,
    pub date_until: String,
    pub unknown_time: bool,
    pub before_at: String,
    pub before_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DateBucket {
    pub day: String,
    pub count: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Conversation {
    pub account_id: String,
    pub conversation_id: String,
    pub name: String,
    pub last_at: String,
    pub preview: String,
    pub count: u64,
    pub category: String,
    pub avatar_path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Page {
    pub records: Vec<Record>,
    pub total: u64,
}
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Stats {
    pub total: u64,
    pub saved: u64,
    pub wechat: u64,
    pub demo: u64,
}
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct ImportResult {
    pub inserted: usize,
    pub duplicates: usize,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct Archive {
    pub format: String,
    pub schema_version: u32,
    pub batches: Vec<RecordBatch>,
}

pub struct Store {
    connection: Connection,
}

fn validate_string(value: &str, name: &str, max: usize, required: bool) -> Result<()> {
    if (required && value.trim().is_empty()) || value.chars().count() > max || value.contains('\0')
    {
        return Err(Error::Invalid(format!("{name} 为空、过长或含有非法字符")));
    }
    Ok(())
}

pub fn validate_batch(batch: &RecordBatch) -> Result<()> {
    if batch.schema_version != 1 {
        return Err(Error::Invalid("不支持的消息契约版本".into()));
    }
    if !["wechat", "demo"].contains(&batch.source.as_str()) {
        return Err(Error::Invalid("不支持的数据来源".into()));
    }
    validate_string(&batch.account_id, "来源账号", 256, true)?;
    validate_string(&batch.stream_id, "数据流", 256, true)?;
    if batch.records.len() > 10_000
        || batch
            .cursor
            .is_some_and(|v| !(0..=9_007_199_254_740_991).contains(&v))
    {
        return Err(Error::Invalid("批次记录数或进度超出范围".into()));
    }
    for item in &batch.records {
        validate_string(&item.source_id, "消息标识", 256, true)?;
        validate_string(&item.conversation_id, "会话标识", 256, true)?;
        validate_string(&item.conversation_name, "会话名称", 256, false)?;
        validate_string(&item.title, "标题", 512, false)?;
        validate_string(&item.text, "正文", 100_000, false)?;
        if serde_json::to_vec(&item.details)?.len() > 12_000_000 {
            return Err(Error::Invalid("原始消息超过单条保全上限".into()));
        }
        if !["text", "link", "image", "file", "video", "audio", "other"]
            .contains(&item.kind.as_str())
        {
            return Err(Error::Invalid("不支持的消息类型".into()));
        }
        DateTime::parse_from_rfc3339(&item.occurred_at)
            .map_err(|_| Error::Invalid("消息时间必须是带时区的 ISO 8601 时间".into()))?;
        if let Some(url) = &item.url {
            validate_string(url, "链接", 4096, false)?;
            if !(url.starts_with("https://") || url.starts_with("http://"))
                || url.chars().any(char::is_control)
            {
                return Err(Error::Invalid("仅支持 HTTP 或 HTTPS 链接".into()));
            }
        }
    }
    Ok(())
}

fn date_bounds(query: &Query) -> Result<(String, String)> {
    let normalize = |value: &str| -> Result<String> {
        if value.is_empty() {
            return Ok(String::new());
        }
        Ok(DateTime::parse_from_rfc3339(value)
            .map_err(|_| Error::Invalid("日期格式无效".into()))?
            .with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Millis, true))
    };
    let from = normalize(&query.date_from)?;
    let until = normalize(&query.date_until)?;
    if !from.is_empty() && !until.is_empty() && from >= until {
        return Err(Error::Invalid("结束日期必须晚于开始日期".into()));
    }
    Ok((from, until))
}
fn read_cte(query: &Query) -> Result<(String, Vec<rusqlite::types::Value>)> {
    let mut condition = " WHERE (?1 = '' OR instr(lower(title || char(10) || body || char(10) || url || char(10) || conversation_name || char(10) || sender), lower(?1)) > 0)
            AND (?2 = '' OR kind = ?2) AND (?3 = '' OR source = ?3)
            AND (?4 = 0 OR saved = 1 OR source_saved=1)
            AND (?5 != 'materials' OR kind IN ('file','image','video','audio','link') OR saved=1 OR origin IN ('favorite','moments'))
            AND (?6 = '' OR origin=?6)
            AND (?7 = '' OR account_id=?7) AND (?8 = '' OR conversation_id=?8)
            AND (?9='' OR coalesce((SELECT category FROM profiles WHERE profiles.account_id=record_index.account_id AND profiles.username=record_index.conversation_id),'unknown')=?9)".to_string();
    if query.text.trim().chars().count() >= 3 && !query.text.contains('\0') {
        // FTS only narrows candidates. The instr predicate above remains authoritative,
        // and quoting prevents user punctuation becoming FTS query syntax.
        condition.push_str(" AND rowid IN (SELECT rowid FROM record_fts WHERE record_fts MATCH ('\"'||replace(lower(?1),'\"','\"\"')||'\"'))");
    }
    // Explicit equalities let SQLite seek the account/conversation index.
    // Keep all user input bound; only fixed SQL clauses are assembled here.
    for (value, clause) in [
        (&query.account_id, " AND account_id=?7"),
        (&query.conversation_id, " AND conversation_id=?8"),
        (&query.origin, " AND origin=?6"),
        (&query.kind, " AND kind=?2"),
    ] {
        if !value.is_empty() {
            condition.push_str(clause);
        }
    }

    let (from, until) = date_bounds(query)?;
    let date_condition="(?10='' OR occurred_at>=?10) AND (?11='' OR occurred_at<?11) AND (?12=0 OR timestamp_known=0) AND ((?10='' AND ?11='') OR timestamp_known=1)";
    if query.view != "materials" {
        condition.push_str(&format!(" AND {date_condition}"));
        if !from.is_empty() {
            condition.push_str(" AND occurred_at>=?10");
        }
        if !until.is_empty() {
            condition.push_str(" AND occurred_at<?11");
        }
    }
    let filtered=format!("WITH filtered AS (SELECT id,occurred_at,timestamp_known,CASE WHEN ?5='materials' AND asset_key!='' THEN source||':'||account_id||':'||asset_key ELSE id END AS dedup_key FROM record_index{condition})");
    let ranked = if query.view == "materials" {
        format!("{filtered}, ranked AS (SELECT *,row_number() OVER (PARTITION BY dedup_key ORDER BY occurred_at DESC,id ASC) AS nth,count(*) OVER (PARTITION BY dedup_key) AS copies FROM filtered)")
    } else {
        format!("{filtered}, ranked AS (SELECT *,1 AS nth,1 AS copies FROM filtered)")
    };
    let cte =
        format!("{ranked}, selected AS (SELECT * FROM ranked WHERE nth=1 AND {date_condition})");
    let values = vec![
        query.text.trim().to_string().into(),
        query.kind.clone().into(),
        query.source.clone().into(),
        (query.saved_only as i64).into(),
        query.view.clone().into(),
        query.origin.clone().into(),
        query.account_id.clone().into(),
        query.conversation_id.clone().into(),
        query.category.clone().into(),
        from.into(),
        until.into(),
        (query.unknown_time as i64).into(),
    ];
    Ok((cte, values))
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        Self::from_connection(Connection::open(path)?)
    }
    pub fn memory() -> Result<Self> {
        Self::from_connection(Connection::open_in_memory()?)
    }
    fn from_connection(connection: Connection) -> Result<Self> {
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;",
        )?;
        let version: u32 = connection.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version == 0 {
            connection.execute_batch(include_str!("../migrations/001_initial.sql"))?;
        } else if version > 8 {
            return Err(Error::Invalid(
                "数据库版本比当前应用新，请升级 LookWechat".into(),
            ));
        }
        if version < 2 {
            connection.execute_batch(include_str!("../migrations/002_library.sql"))?;
        }
        if version < 3 {
            connection.execute_batch(include_str!("../migrations/003_read_index.sql"))?;
        }
        if version < 4 {
            connection.execute_batch(include_str!("../migrations/004_visuals.sql"))?;
        }
        if version < 5 {
            connection.execute_batch(include_str!("../migrations/005_startup_indexes.sql"))?;
        }
        if version < 6 {
            connection.execute_batch(include_str!("../migrations/006_dates.sql"))?;
        }
        if version < 7 {
            connection.execute_batch(include_str!("../migrations/007_room_members.sql"))?;
        }
        if version < 8 {
            connection.execute_batch(include_str!("../migrations/008_full_text.sql"))?;
        }
        Ok(Self { connection })
    }

    /// All batches and their cursors are committed together; replays are idempotent.
    pub fn ingest(&mut self, batches: &[RecordBatch]) -> Result<ImportResult> {
        self.ingest_mode(batches, false)
    }
    /// Fast messages must never erase richer metadata restored by the full reader.
    pub fn ingest_new(&mut self, batches: &[RecordBatch]) -> Result<ImportResult> {
        self.ingest_mode(batches, true)
    }
    fn ingest_mode(&mut self, batches: &[RecordBatch], insert_only: bool) -> Result<ImportResult> {
        if batches.len() > 100 || batches.iter().map(|b| b.records.len()).sum::<usize>() > 10_000 {
            return Err(Error::Invalid(
                "单次最多导入 100 个数据流、10,000 条内容，请分批导入".into(),
            ));
        }
        for batch in batches {
            validate_batch(batch)?;
        }
        let tx = self.connection.transaction()?;
        let mut result = ImportResult::default();
        for batch in batches {
            for input in &batch.records {
                let identity = serde_json::to_vec(&(
                    &batch.source,
                    &batch.account_id,
                    &batch.stream_id,
                    &input.conversation_id,
                    &input.source_id,
                ))?;
                let id = format!("{:x}", Sha256::digest(identity));
                let mut normalized = input.clone();
                normalized.occurred_at = DateTime::parse_from_rfc3339(&input.occurred_at)
                    .map_err(|_| Error::Invalid("无效时间".into()))?
                    .with_timezone(&Utc)
                    .to_rfc3339_opts(SecondsFormat::Millis, true);
                let inserted = tx.execute(
                    "INSERT INTO records(id, source, account_id, stream_id, source_id, conversation_id, kind, title, body, occurred_at, payload, saved)
                     VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,body=excluded.body,occurred_at=excluded.occurred_at,payload=excluded.payload WHERE ?13=0 AND records.payload!=excluded.payload",
                    params![id, batch.source, batch.account_id, batch.stream_id, normalized.source_id,
                        normalized.conversation_id, normalized.kind, normalized.title, normalized.text,
                        normalized.occurred_at, serde_json::to_string(&normalized)?, normalized.saved, insert_only],
                )?;
                result.inserted += inserted;
                result.duplicates += usize::from(inserted == 0);
            }
            if let Some(position) = batch.cursor {
                // A fast text pass must not skip the full reader's attachment work.
                let cursor_source = if insert_only { format!("{}:watch", batch.source) } else { batch.source.clone() };
                tx.execute("INSERT INTO cursors VALUES(?1, ?2, ?3, ?4)
                    ON CONFLICT(source, account_id, stream_id) DO UPDATE SET position = MAX(position, excluded.position)",
                    params![cursor_source, batch.account_id, batch.stream_id, position])?;
            }
        }
        tx.commit()?;
        Ok(result)
    }

    pub fn cursor(&self, source: &str, account: &str, stream: &str) -> Result<Option<i64>> {
        Ok(self
            .connection
            .query_row(
                "SELECT position FROM cursors WHERE source=?1 AND account_id=?2 AND stream_id=?3",
                params![source, account, stream],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn query(&self, query: &Query) -> Result<Page> {
        let (cte, mut values) = read_cte(query)?;
        let total = self.connection.query_row(
            &format!("{cte} SELECT count(*) FROM selected"),
            rusqlite::params_from_iter(&values),
            |r| r.get(0),
        )?;
        values.push((query.limit.clamp(1, 10_000) as i64).into());
        values.push((query.offset as i64).into());
        let cursor = if query.before_at.is_empty() && query.before_id.is_empty() {
            ""
        } else {
            if query.before_id.is_empty() || query.before_id.len() > 256 || query.offset != 0 {
                return Err(Error::Invalid("无效聊天翻页位置".into()));
            }
            let at = DateTime::parse_from_rfc3339(&query.before_at)
                .map_err(|_| Error::Invalid("无效聊天翻页时间".into()))?
                .with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true);
            values.push(at.into());
            values.push(query.before_id.clone().into());
            " WHERE s.occurred_at<=?15 AND (s.occurred_at<?15 OR s.id>?16)"
        };
        let mut stmt=self.connection.prepare(&format!("{cte} SELECT r.id,r.source,r.account_id,r.stream_id,r.saved,r.payload,s.copies FROM selected s JOIN records r ON r.id=s.id{cursor} ORDER BY s.occurred_at DESC,s.id ASC LIMIT ?13 OFFSET ?14"))?;
        let tuples = stmt.query_map(rusqlite::params_from_iter(&values), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, bool>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, u64>(6)?,
            ))
        })?;
        let mut records = Vec::new();
        for row in tuples {
            let (id, source, account_id, stream_id, saved, payload, copies) = row?;
            let mut input: RecordInput = serde_json::from_str(&payload)?;
            input.saved = saved;
            if input.details.is_object() {
                input.details["occurrences"] = serde_json::json!(copies);
            }
            records.push(Record {
                id,
                source,
                account_id,
                stream_id,
                saved,
                record: input,
            });
        }
        Ok(Page { records, total })
    }

    pub fn date_buckets(&self, query: &Query) -> Result<Vec<DateBucket>> {
        if query.view == "chats"
            && (query.account_id.is_empty() || query.conversation_id.is_empty())
        {
            return Ok(Vec::new());
        }
        let mut scope = query.clone();
        scope.date_from.clear();
        scope.date_until.clear();
        scope.unknown_time = false;
        let (cte, values) = read_cte(&scope)?;
        let mut stmt=self.connection.prepare(&format!("{cte} SELECT CASE WHEN timestamp_known=0 THEN '' ELSE coalesce(strftime('%Y-%m-%d',occurred_at,'localtime'),'') END AS day,count(*) FROM selected GROUP BY day ORDER BY day DESC"))?;
        let rows = stmt.query_map(rusqlite::params_from_iter(&values), |r| {
            Ok(DateBucket {
                day: r.get(0)?,
                count: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }

    pub fn stats(&self) -> Result<Stats> {
        Ok(self.connection.query_row("SELECT count(*), coalesce(sum(saved),0), coalesce(sum(source='wechat'),0), coalesce(sum(source='demo'),0) FROM record_index", [], |r|
            Ok(Stats { total: r.get(0)?, saved: r.get(1)?, wechat: r.get(2)?, demo: r.get(3)? }))?)
    }

    pub fn cursors(&self) -> Result<BTreeMap<String, i64>> {
        self.reader_cursors(false)
    }

    pub fn watch_cursors(&self) -> Result<BTreeMap<String, i64>> {
        self.reader_cursors(true)
    }

    fn reader_cursors(&self, watch: bool) -> Result<BTreeMap<String, i64>> {
        let mut stmt = self
            .connection
            .prepare("SELECT account_id,stream_id,MAX(position) FROM cursors WHERE source='wechat' OR (?1 AND source='wechat:watch') GROUP BY account_id,stream_id")?;
        let rows = stmt.query_map([watch], |r| {
            Ok((
                format!("{}|{}", r.get::<_, String>(0)?, r.get::<_, String>(1)?),
                r.get(2)?,
            ))
        })?;
        Ok(rows.collect::<std::result::Result<BTreeMap<_, _>, _>>()?)
    }

    pub fn get_record(&self, id: &str) -> Result<Record> {
        let row = self.connection.query_row(
            "SELECT source,account_id,stream_id,saved,payload FROM records WHERE id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, bool>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )?;
        let mut record: RecordInput = serde_json::from_str(&row.4)?;
        record.saved = row.3;
        Ok(Record {
            id: id.into(),
            source: row.0,
            account_id: row.1,
            stream_id: row.2,
            saved: row.3,
            record,
        })
    }

    pub fn conversations(&self, text: &str) -> Result<Vec<Conversation>> {
        self.account_conversations(text, None)
    }

    pub fn account_conversations(&self, text: &str, account: Option<&str>) -> Result<Vec<Conversation>> {
        // An empty search must not concatenate/lowercase all historical bodies.
        let having = if text.trim().is_empty() {
            "HAVING ?1=''"
        } else {
            "HAVING max(instr(lower(title||' '||body||' '||url||' '||sender||' '||conversation_name),lower(?1)))>0"
        };
        let mut stmt=self.connection.prepare(&format!("WITH groups AS (SELECT account_id,conversation_id,count(*) AS n,max(occurred_at) AS latest FROM record_index WHERE origin='chat' AND (?2 IS NULL OR (source='wechat' AND account_id=?2)) GROUP BY account_id,conversation_id {having}) SELECT g.account_id,g.conversation_id,g.latest,g.n,r.conversation_name,r.body,r.sender FROM groups g JOIN record_index r ON r.id=(SELECT id FROM record_index WHERE account_id=g.account_id AND conversation_id=g.conversation_id AND origin='chat' AND (?2 IS NULL OR source='wechat') ORDER BY occurred_at DESC,id ASC LIMIT 1) ORDER BY g.latest DESC LIMIT 2000"))?;
        let rows = stmt.query_map(params![text.trim(),account], |r| {
            Ok(Conversation {
                account_id: r.get(0)?,
                conversation_id: r.get(1)?,
                last_at: r.get(2)?,
                count: r.get(3)?,
                category: String::new(),
                avatar_path: None,
                name: r.get(4)?,
                preview: message_display::group_body(&r.get::<_, String>(5)?, &r.get::<_, String>(1)?, &r.get::<_, String>(6)?).chars().take(100).collect(),
            })
        })?;
        let mut conversations = rows.collect::<std::result::Result<Vec<_>, _>>()?;
        for item in &mut conversations {
            let p = self.profile(&item.account_id, &item.conversation_id)?;
            if let Some(name) = p["name"].as_str() {
                if name != item.conversation_id {
                    item.name = name.into();
                }
            }
            item.category = p["category"].as_str().unwrap_or("unknown").into();
            item.avatar_path = p["avatar_path"].as_str().map(String::from);
        }
        Ok(conversations)
    }

    pub fn context(&self, id: &str) -> Result<Page> {
        let anchor = self.get_record(id)?;
        if anchor
            .record
            .details
            .get("origin")
            .and_then(|v| v.as_str())
            .unwrap_or("chat")
            != "chat"
        {
            return Err(Error::Invalid("这条内容没有聊天上下文".into()));
        }
        let mut ids = Vec::new();
        for (sign, order) in [("<=", "DESC"), (">", "ASC")] {
            let mut stmt=self.connection.prepare(&format!("SELECT id FROM record_index WHERE account_id=?1 AND conversation_id=?2 AND origin='chat' AND source=?5 AND (occurred_at,id) {sign} (?3,?4) ORDER BY occurred_at {order},id {order} LIMIT 25"))?;
            for value in stmt.query_map(
                params![
                    anchor.account_id,
                    anchor.record.conversation_id,
                    anchor.record.occurred_at,
                    anchor.id,
                    anchor.source
                ],
                |r| r.get::<_, String>(0),
            )? {
                ids.push(value?);
            }
        }
        let mut records = ids
            .iter()
            .map(|id| self.get_record(id))
            .collect::<Result<Vec<_>>>()?;
        records.sort_by(|a, b| (&a.record.occurred_at, &a.id).cmp(&(&b.record.occurred_at, &b.id)));
        Ok(Page {
            total: records.len() as u64,
            records,
        })
    }

    pub fn asset_sources(&self, id: &str) -> Result<Page> {
        let anchor = self.get_record(id)?;
        let key = anchor.record.details["asset_key"].as_str().unwrap_or("");
        if key.is_empty() {
            return Ok(Page {
                total: 1,
                records: vec![anchor],
            });
        }
        let mut stmt=self.connection.prepare("SELECT id FROM record_index WHERE source=?1 AND account_id=?2 AND asset_key=?3 ORDER BY occurred_at DESC LIMIT 1000")?;
        let ids = stmt
            .query_map(params![anchor.source, anchor.account_id, key], |r| {
                r.get::<_, String>(0)
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let records = ids
            .iter()
            .map(|id| self.get_record(id))
            .collect::<Result<Vec<_>>>()?;
        Ok(Page {
            total: records.len() as u64,
            records,
        })
    }

    pub fn set_saved(&self, id: &str, saved: bool) -> Result<()> {
        if self.connection.execute(
            "UPDATE records SET saved=?2 WHERE id=?1",
            params![id, saved],
        )? != 1
        {
            return Err(Error::Invalid("这条内容已不存在，请刷新列表".into()));
        }
        Ok(())
    }

    pub fn export(&self, query: &Query, format: &str) -> Result<String> {
        let page = self.query(&Query {
            limit: 10_000,
            offset: 0,
            ..query.clone()
        })?;
        if page.total > 10_000 {
            return Err(Error::Invalid("导出超过 10,000 条，请缩小筛选范围".into()));
        }
        match format {
            "json" => {
                let mut groups: BTreeMap<(String, String, String), Vec<RecordInput>> =
                    BTreeMap::new();
                for row in page.records {
                    groups
                        .entry((row.source, row.account_id, row.stream_id))
                        .or_default()
                        .push(row.record);
                }
                let batches = groups
                    .into_iter()
                    .map(|((source, account_id, stream_id), records)| RecordBatch {
                        schema_version: 1,
                        source,
                        account_id,
                        stream_id,
                        records,
                        cursor: None,
                    })
                    .collect();
                Ok(serde_json::to_string_pretty(&Archive {
                    format: "lookwechat.archive".into(),
                    schema_version: 1,
                    batches,
                })?)
            }
            "markdown" => {
                let mut text = String::from("# LookWechat 内容导出\n\n");
                for row in page.records {
                    let input = row.record;
                    text.push_str(&format!(
                        "## {}\n\n> {} · {}\n\n{}\n\n",
                        escape_md(&input.title),
                        input.occurred_at,
                        escape_md(&input.conversation_name),
                        escape_md(&input.text)
                    ));
                    if let Some(url) = input.url {
                        text.push_str(&format!("来源：{}\n\n", escape_md(&url)));
                    }
                    text.push_str("---\n\n");
                }
                Ok(text)
            }
            _ => Err(Error::Invalid("不支持的导出格式".into())),
        }
    }
}

fn escape_md(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\\', "\\\\")
        .replace('*', "\\*")
        .replace('_', "\\_")
        .replace('[', "\\[")
        .replace(']', "\\]")
        .replace('`', "\\`")
        .replace('#', "\\#")
}
