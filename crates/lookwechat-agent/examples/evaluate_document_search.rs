//! Opt-in real provider roundtrip with ONLY authored records and an artificial document reader.
use lookwechat_agent::{
    runtime::{self, RunContext, RunResult},
    storage::AgentStore,
};
use lookwechat_core::{RecordBatch, RecordInput, Store};
use serde_json::json;
use std::sync::{Arc, Mutex};

#[tokio::main]
async fn main() {
    if let Err(error) = evaluate().await {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
async fn evaluate() -> Result<(), String> {
    let path = std::env::args()
        .nth(1)
        .ok_or("Specify existing AI settings database")?;
    if !std::path::Path::new(&path).is_file() {
        return Err("Settings database missing".into());
    }
    let mut settings = AgentStore::open(path)?.settings()?;
    settings.validate()?;
    let key = settings.api_key()?;
    let temp = tempfile::tempdir().map_err(|_| "Cannot create authored library")?;
    let library = temp.path().join("authored.sqlite3");
    let mut store = Store::open(&library).map_err(|_| "Cannot open authored library")?;
    store.ingest(&[RecordBatch{schema_version:1,source:"wechat".into(),account_id:"authored".into(),stream_id:"authored".into(),cursor:None,
        records:(0..2).map(|i|RecordInput{source_id:i.to_string(),conversation_id:"authored-room".into(),conversation_name:"人工测试群".into(),kind:"file".into(),
            title:format!("资料-{i}.txt"),text:"文件分享".into(),occurred_at:format!("2026-09-16T0{}:00:00Z",9-i),url:None,saved:false,
            details:json!({"origin":"chat","sender":"人工成员","attachments":[{"name":format!("资料-{i}.txt")}]})}).collect()}]).map_err(|_|"Cannot ingest authored data")?;
    let context = RunContext {
        documents: Some(Arc::new(|row, page, offset, query, _| {
            Box::pin(async move {
                if page != 1 || offset != 0 {
                    return Err("Authored file has one page".into());
                }
                let body = if row.record.source_id == "1" {
                    "北极星项目预算为7万元，负责人为人工甲。"
                } else {
                    "普通会议记录，待确认时间。"
                };
                let pages = if body.contains(&query) {
                    vec![json!({"page":1,"start":0,"end":body.chars().count(),"text":body})]
                } else {
                    vec![]
                };
                Ok(
                    json!({"pages":pages,"scanned_pages":[1],"empty_pages":[],"total_pages":1,"has_more":false,"sha256":"a".repeat(64)}),
                )
            })
        })),
        path: library,
        account: "authored".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: tokio_util::sync::CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let result=runtime::run(settings,key,"我不记得文件名。请在附件正文中找‘北极星’，查完当前候选文件，告诉我预算和负责人，附来源与页码，并说明实际读取范围。".into(),vec![],context).await;
    let scans: Vec<_> = result
        .blocks
        .iter()
        .filter(|b| b.action == "search_documents")
        .collect();
    let matched = scans
        .iter()
        .flat_map(|b| b.data["documents"].as_array().into_iter().flatten())
        .find(|d| d["status"] == "matched");
    let cited = matched
        .and_then(|d| d["record"]["id"].as_str())
        .is_some_and(|id| result.text.contains(id) && result.citations.iter().any(|c| c.id == id));
    let coverage = scans
        .last()
        .map(|b| b.data["search_coverage"].clone())
        .unwrap_or_default();
    let passed = result.state == "completed"
        && coverage["attempted_records"] == 2
        && coverage["matched_records"] == 1
        && cited
        && result.text.contains("7万")
        && result.text.contains("人工甲");
    println!(
        "{}",
        json!({"passed":passed,"state":result.state,"attempted_records":coverage["attempted_records"],"matched_records":coverage["matched_records"],"cited_matching_file":cited,"authored_only":true,"input_tokens":result.input_tokens,"output_tokens":result.output_tokens})
    );
    if !passed {
        return Err("Authored document search evaluation failed".into());
    }
    Ok(())
}
