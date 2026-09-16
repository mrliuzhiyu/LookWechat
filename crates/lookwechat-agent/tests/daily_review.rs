//! Authored records only. These tests verify evidence/coverage, not model reasoning quality.
use lookwechat_agent::{
    runtime::{RunContext, RunResult},
    tools::{Arguments, WechatTool},
};
use lookwechat_core::{Query, RecordBatch, RecordInput, Store};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use tokio_util::sync::CancellationToken;

fn record(index: usize) -> RecordInput {
    RecordInput {
        source_id: index.to_string(),
        conversation_id: "authored-room".into(),
        conversation_name: "人工测试群".into(),
        kind: "text".into(),
        title: String::new(),
        text: format!("人工记录 {index}"),
        occurred_at: "2026-09-15T08:00:00Z".into(),
        url: None,
        saved: false,
        details: json!({"origin":"chat","sender":"我","sender_id":if index%2==0{"authored-self"}else{"authored-other"},
            "raw":{"private":"DO_NOT_EXPORT_RAW"},"attachments":[{"name":"人工.txt","locator":"DO_NOT_EXPORT_PATH"}]}),
    }
}
fn ingest(store: &mut Store, account: &str, records: Vec<RecordInput>) {
    store
        .ingest(&[RecordBatch {
            schema_version: 1,
            source: "wechat".into(),
            account_id: account.into(),
            stream_id: "authored".into(),
            cursor: None,
            records,
        }])
        .unwrap();
}
fn context(path: &Path) -> RunContext {
    RunContext {
        documents: None,
        path: path.into(),
        account: "authored-self".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    }
}
fn args() -> Arguments {
    Arguments {
        action: "review_day".into(),
        date_from: "2026-09-15T00:00:00Z".into(),
        date_until: "2026-09-16T00:00:00Z".into(),
        ..Default::default()
    }
}
async fn read(tool: &WechatTool, args: Arguments) -> Value {
    serde_json::from_str(&tool.execute(args).await.unwrap()).unwrap()
}

#[tokio::test]
async fn measured_coverage_deduplicates_and_snapshot_survives_imports() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    ingest(&mut store, "authored-self", (0..67).map(record).collect());
    ingest(&mut store, "other-account", vec![record(0)]);
    let mut unknown = record(100);
    unknown.details["timestamp_known"] = json!(false);
    let mut favorite = record(101);
    favorite.details["origin"] = json!("favorite");
    let mut tomorrow = record(102);
    tomorrow.occurred_at = "2026-09-16T00:00:00Z".into();
    ingest(
        &mut store,
        "authored-self",
        vec![unknown, favorite, tomorrow],
    );
    let ctx = context(&path);
    let tool = WechatTool(ctx.clone());
    let first = read(&tool, args()).await;
    assert_eq!(first["total"], 67);
    assert_eq!(first["coverage"]["read_records"], 30);
    assert_eq!(first["coverage"]["unknown_time_records"], 1);
    assert_eq!(read(&tool, args()).await["coverage"]["read_records"], 30);
    let mut new = record(200);
    new.occurred_at = "2026-09-15T23:00:00Z".into();
    ingest(&mut store, "authored-self", vec![new]);
    let second = read(
        &tool,
        serde_json::from_value(first["next_query"].clone()).unwrap(),
    )
    .await;
    assert_eq!(second["total"], 67);
    assert_eq!(second["coverage"]["read_records"], 60);
    let last = read(
        &tool,
        serde_json::from_value(second["next_query"].clone()).unwrap(),
    )
    .await;
    assert_eq!(last["coverage"]["read_records"], 67);
    assert_eq!(last["coverage"]["unread_records"], 0);
    assert_eq!(last["coverage"]["self_records"], 34);
    assert_eq!(last["coverage"]["other_records"], 33);
    assert_eq!(last["has_more"], false);
    let serialized = serde_json::to_string(&*ctx.result.lock().unwrap()).unwrap();
    assert!(!serialized.contains("DO_NOT_EXPORT"));
    assert!(!serialized.contains("\"daily\""));
    assert_eq!(ctx.result.lock().unwrap().citations.len(), 67);
    let new_tool = WechatTool(context(&path));
    assert!(new_tool
        .execute(serde_json::from_value(first["next_query"].clone()).unwrap())
        .await
        .unwrap_err()
        .contains("已变化"));
    assert_eq!(read(&new_tool, args()).await["total"], 68);
}

#[tokio::test]
async fn continuation_in_a_new_turn_counts_only_that_turn() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    ingest(&mut store, "authored-self", (0..40).map(record).collect());
    let first = read(&WechatTool(context(&path)), args()).await;
    let next = read(
        &WechatTool(context(&path)),
        serde_json::from_value(first["next_query"].clone()).unwrap(),
    )
    .await;
    assert_eq!(next["coverage"]["read_records"], 10);
    assert_eq!(next["coverage"]["unread_records"], 30);
    assert_eq!(next["has_more"], false); // Reaching the tail does not imply full coverage.
}

#[tokio::test]
async fn scopes_missing_identity_and_nontext_are_not_hidden() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    let mut missing = record(0);
    missing.details = json!({"origin":"chat","sender":"我"});
    missing.text = "人工长文".repeat(1500);
    let mut voice = record(1);
    voice.kind = "audio".into();
    let mut outside = record(2);
    outside.conversation_id = "outside".into();
    ingest(&mut store, "authored-self", vec![missing, voice, outside]);
    let ctx = context(&path);
    ctx.result.lock().unwrap().scope = lookwechat_agent::scope::QueryScope {
        conversation_id: "authored-room".into(),
        date_from: args().date_from,
        date_until: args().date_until,
    };
    let value = read(&WechatTool(ctx.clone()), args()).await;
    assert_eq!(value["total"], 2);
    assert_eq!(value["coverage"]["unknown_sender_records"], 1);
    assert_eq!(value["coverage"]["excerpt_records"], 1);
    assert_eq!(value["coverage"]["uninterpreted_media_records"], 1);
    assert!(value["coverage"]["unknown_time_records"].is_null());
    let mut bad = args();
    bad.conversation_id = "outside".into();
    assert!(WechatTool(ctx).execute(bad).await.is_err());
}

#[tokio::test]
async fn quoted_and_forwarded_messages_keep_attribution_without_private_metadata() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    let mut quote = record(0);
    quote.text = "收到".into();
    quote.details["rich"] = json!({"type":"quote","sender":"人工同事","text":"我已经提交报告","source_id":"PRIVATE_QUOTE_ID"});
    let mut forward = record(2);
    forward.text = "人工同事：我完成了登记".into();
    forward.details["rich"] = json!({"type":"forward","items":[{"locator":"PRIVATE_CHILD_PATH"}]});
    ingest(&mut store, "authored-self", vec![quote, forward]);
    let value = read(&WechatTool(context(&path)), args()).await;
    let rows = value["records"].as_array().unwrap();
    let quote = rows.iter().find(|r| r["message_type"] == "quote").unwrap();
    assert_eq!(quote["sender_role"], "self");
    assert_eq!(quote["quote"]["sender"], "人工同事");
    assert!(rows.iter().any(|r| r["message_type"] == "forward"));
    assert!(!value.to_string().contains("PRIVATE_"));
}

#[tokio::test]
async fn failed_account_recheck_does_not_count_unpublished_records() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    ingest(&mut store, "authored-self", (0..40).map(record).collect());
    let mut ctx = context(&path);
    let calls = Arc::new(AtomicUsize::new(0));
    ctx.gate = Arc::new(move || {
        let fail = calls.fetch_add(1, Ordering::SeqCst) == 1;
        Box::pin(async move {
            if fail {
                Err("人工账号核验失败".into())
            } else {
                Ok(())
            }
        })
    });
    let tool = WechatTool(ctx.clone());
    assert!(tool.execute(args()).await.is_err());
    assert!(ctx.result.lock().unwrap().blocks.is_empty());
    assert!(ctx.result.lock().unwrap().citations.is_empty());
    assert_eq!(read(&tool, args()).await["coverage"]["read_records"], 30);
}

#[tokio::test]
async fn parallel_day_reads_keep_their_own_conversation_boundaries() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    let mut other = record(50);
    other.conversation_id = "other-room".into();
    let mut data: Vec<RecordInput> = (0..31).map(record).collect();
    data.push(other);
    ingest(&mut store, "authored-self", data);
    let tool = WechatTool(context(&path));
    let mut one = args();
    one.conversation_id = "authored-room".into();
    let mut two = args();
    two.conversation_id = "other-room".into();
    let (one, two) = tokio::join!(read(&tool, one), read(&tool, two));
    assert_eq!(one["total"], 31);
    assert_eq!(two["total"], 1);
    assert!(one["records"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["conversation_id"] == "authored-room"));
    assert!(two["records"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["conversation_id"] == "other-room"));
}

#[test]
fn core_read_transaction_keeps_a_single_database_version() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut writer = Store::open(&path).unwrap();
    ingest(&mut writer, "authored-self", vec![record(0)]);
    let reader = Store::open_read_only(&path).unwrap();
    reader
        .agent_read_snapshot(|snapshot| {
            assert_eq!(snapshot.query(&Query::default())?.total, 1);
            ingest(&mut writer, "authored-self", vec![record(1)]);
            assert_eq!(snapshot.query(&Query::default())?.total, 1);
            Ok(())
        })
        .unwrap();
    assert_eq!(reader.query(&Query::default()).unwrap().total, 2);
}

#[tokio::test]
async fn cap_and_empty_days_never_imply_a_complete_workday() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    ingest(&mut store, "authored-self", (0..2001).map(record).collect());
    let tool = WechatTool(context(&path));
    let value = read(&tool, args()).await;
    assert_eq!(value["total"], 2001);
    assert_eq!(value["coverage"]["captured_records"], 2000);
    assert_eq!(value["coverage"]["snapshot_capped"], true);
    assert_eq!(value["coverage"]["unread_records"], 1971);
    let mut empty = args();
    empty.date_from = "2026-09-16T00:00:00Z".into();
    empty.date_until = "2026-09-17T00:00:00Z".into();
    let value = read(&tool, empty).await;
    assert_eq!(value["total"], 0);
    assert_eq!(value["has_more"], false);
}

#[tokio::test]
async fn rejects_sampling_unbound_cursors_and_oversized_days() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    Store::open(&path).unwrap();
    let tool = WechatTool(context(&path));
    let mut bad = args();
    bad.text = "已完成".into();
    assert!(tool.execute(bad).await.is_err());
    let mut bad = args();
    bad.offset = 30;
    assert!(tool.execute(bad).await.is_err());
    let mut bad = args();
    bad.date_until = "2026-09-17T00:00:00Z".into();
    assert!(tool.execute(bad).await.is_err());
    // Explicit DST fall-back day: independent offsets yield 25 hours.
    let mut dst = args();
    dst.date_from = "2026-11-01T00:00:00-05:00".into();
    dst.date_until = "2026-11-02T00:00:00-06:00".into();
    assert_eq!(read(&tool, dst).await["total"], 0);
}

#[test]
fn sender_identity_is_conservative_and_ignores_display_names() {
    let temp = tempfile::tempdir().unwrap();
    let mut store = Store::open(temp.path().join("authored.db")).unwrap();
    ingest(&mut store, "authored-self_a1B2", vec![record(0)]);
    let mut row = store
        .query(&Query {
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records
        .remove(0);
    assert_eq!(row.sender_role(), "self");
    row.account_id = "authored-self_long_suffix".into();
    assert_eq!(row.sender_role(), "other");
    row.record.details = json!({"sender":"我"});
    assert_eq!(row.sender_role(), "unknown");
    row.account_id = "authored-self".into();
    row.record.details = json!({"raw":{"_sender":"authored-self"}});
    assert_eq!(row.sender_role(), "self");
    row.record.details["origin"] = json!("favorite");
    assert_eq!(row.sender_role(), "unknown");
}
