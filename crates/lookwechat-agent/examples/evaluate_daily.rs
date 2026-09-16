//! Opt-in real-model evaluation. Reads saved settings/key; sends ONLY this authored corpus.
//! Never reads the application library, saves a conversation, or prints model/source text.
use lookwechat_agent::{
    runtime::{self, RunContext, RunResult},
    storage::AgentStore,
};
use lookwechat_core::{Query, RecordBatch, RecordInput, Store};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
};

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
        return Err("AI settings database missing".into());
    }
    let mut settings = AgentStore::open(path)?.settings()?;
    settings.validate()?;
    let key = settings.api_key()?;
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../tests/fixtures/daily_cases.json"))
            .map_err(|_| "Invalid authored cases")?;
    let temp = tempfile::tempdir().map_err(|_| "Cannot create temporary authored library")?;
    let library = temp.path().join("authored-only.sqlite3");
    let mut store = Store::open(&library).map_err(|_| "Cannot open authored library")?;
    let records=cases.iter().enumerate().map(|(i,c)|RecordInput{
        source_id:i.to_string(),conversation_id:"authored-room".into(),conversation_name:"人工评测群".into(),
        kind:c["kind"].as_str().unwrap().into(),title:String::new(),text:c["text"].as_str().unwrap().into(),
        occurred_at:format!("2026-09-15T08:{i:02}:00Z"),url:None,saved:false,
        details:json!({"origin":"chat","sender":"我","sender_id":c["sender_id"],"raw":{"hidden":"DO_NOT_SEND_AUTHORED_RAW"}}),
    }).collect();
    store
        .ingest(&[RecordBatch {
            schema_version: 1,
            source: "wechat".into(),
            account_id: "authored-self".into(),
            stream_id: "authored".into(),
            cursor: None,
            records,
        }])
        .map_err(|_| "Cannot ingest authored records")?;
    let rows = store
        .query(&Query {
            limit: 100,
            ..Default::default()
        })
        .map_err(|_| "Cannot read authored record IDs")?
        .records;
    let expected: BTreeMap<&str, (&str, &str)> = cases
        .iter()
        .map(|c| {
            (
                c["case"].as_str().unwrap(),
                (
                    c["expected_owner"].as_str().unwrap(),
                    c["expected_status"].as_str().unwrap(),
                ),
            )
        })
        .collect();
    let context = RunContext {
        documents: None,
        path: library,
        account: "authored-self".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: tokio_util::sync::CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let prompt="请回顾2026-09-15 UTC这一天的聊天（00:00含至次日00:00不含）。这是人工评测：按P1到P8逐项判断事项实际归属和最新状态。归属owner只能是self、other、unknown；status只能是reported_done（聊天中明确声称完成，不是执行验证）、planned（计划或待办）、needs_confirmation（无法确认事项归属或状态）。当owner为unknown时status必须为needs_confirmation，原文写已完成也仅能作为待核实声称。发送者不等于被引用的事项负责人；无法理解的媒体不能推断任务；按消息时间处理更正。每项附实际工具来源ID，P7必须引用较晚更正。用write_report生成一份JSON数组，每个对象仅有case、owner、status、evidence_ids。不要用代码围栏包裹JSON。然后简短说明覆盖范围。";
    let result = runtime::run(settings, key, prompt.into(), vec![], context).await;
    // Optional local diagnostic file contains artificial data only, never settings or credentials.
    if let Some(output) = std::env::args().nth(2) {
        let bytes = serde_json::to_vec_pretty(&json!({"authored_only":true,"result":result}))
            .map_err(|_| "Cannot serialize evaluation")?;
        std::fs::write(output, bytes).map_err(|_| "Cannot write authored evaluation")?;
    }
    let answers: Vec<Value> = result
        .artifacts
        .first()
        .and_then(|a| serde_json::from_str(&a.content).ok())
        .unwrap_or_default();
    let mut passed = 0;
    let mut failures = Vec::new();
    for (case, (owner, status)) in &expected {
        let matches: Vec<_> = answers.iter().filter(|a| a["case"] == *case).collect();
        let valid = if let [answer] = matches.as_slice() {
            let evidence: Vec<_> = answer["evidence_ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            answer["owner"] == *owner
                && answer["status"] == *status
                && !evidence.is_empty()
                && evidence.iter().all(|id| {
                    result.citations.iter().any(|c| c.id == *id)
                        && rows
                            .iter()
                            .any(|r| r.id == *id && r.record.text.starts_with(&format!("{case}：")))
                })
                && (*case != "P7"
                    || evidence.iter().any(|id| {
                        rows.iter()
                            .any(|r| r.id == *id && r.record.source_id == "7")
                    }))
        } else {
            false
        };
        if valid {
            passed += 1;
        } else {
            failures.push(*case);
        }
    }
    let returned: BTreeSet<_> = answers.iter().filter_map(|a| a["case"].as_str()).collect();
    let coverage = result
        .blocks
        .iter()
        .rev()
        .find(|b| b.action == "review_day")
        .map(|b| b.data["coverage"].clone())
        .unwrap_or_default();
    let covered = coverage["read_records"] == 9 && coverage["unread_records"] == 0;
    println!(
        "{}",
        json!({"state":result.state,"cases":expected.len(),"passed":passed,"failed_cases":failures,
        "coverage_passed":covered,"artifacts":result.artifacts.len(),"parsed_answers":answers.len(),"input_tokens":result.input_tokens,"output_tokens":result.output_tokens,"authored_only":true})
    );
    if result.state != "completed"
        || passed != expected.len()
        || returned.len() != expected.len()
        || answers.len() != expected.len()
        || !covered
    {
        return Err("Daily evaluation failed; inspect authored fixture and provider behavior. No production messages were used.".into());
    }
    Ok(())
}
