//! Artificial filenames and body-only keywords; no production attachments are used.
use lookwechat_agent::{
    runtime::{DocumentReader, RunContext, RunResult},
    scope::QueryScope,
    tools::{Arguments, WechatTool},
};
use lookwechat_core::{Query, RecordBatch, RecordInput, Store};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
};
use tokio_util::sync::CancellationToken;

fn batch(account: &str) -> RecordBatch {
    RecordBatch {schema_version:1,source:"wechat".into(),account_id:account.into(),stream_id:"authored".into(),cursor:None,
        records:(0..3).map(|i|RecordInput{source_id:i.to_string(),conversation_id:"room".into(),conversation_name:"人工资料群".into(),kind:"file".into(),
            title:format!("无关键词-{i}.pdf"),text:"附件分享".into(),occurred_at:format!("2026-09-16T0{}:00:00Z",9-i),url:None,saved:false,
            details:json!({"origin":"chat","sender_id":account,"raw":{"secret":"PRIVATE_RAW"},"attachments":[{"name":"人工文件.pdf","locator":"PRIVATE_LOCATOR"}]})}).collect()}
}
fn context(path: &Path, reader: DocumentReader) -> RunContext {
    RunContext {
        documents: Some(reader),
        path: path.into(),
        account: "first".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    }
}
fn args() -> Arguments {
    Arguments {
        action: "search_documents".into(),
        text: "预算".into(),
        ..Default::default()
    }
}
async fn read(tool: &WechatTool, args: Arguments) -> Value {
    serde_json::from_str(&tool.execute(args).await.unwrap()).unwrap()
}
fn next(value: &Value) -> Arguments {
    serde_json::from_value(value["next_query"].clone()).unwrap()
}

#[tokio::test]
async fn body_search_continues_inside_a_file_before_advancing_and_keeps_failure_distinct() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    store.ingest(&[batch("first"), batch("second")]).unwrap();
    let reader: DocumentReader = Arc::new(|row, page, offset, text, hash| {
        Box::pin(async move {
            assert_eq!(row.account_id, "first");
            assert_eq!(text, "预算");
            assert_eq!(offset, 0);
            assert!(!row.record.title.contains(&text));
            if row.record.source_id == "2" {
                return Err("PRIVATE_ERROR_DETAILS".into());
            }
            if row.record.source_id == "0" && page == 1 {
                assert!(hash.is_empty());
                return Ok(
                    json!({"pages":[],"scanned_pages":[1,2,3,4],"empty_pages":[2],"total_pages":5,"has_more":true,"next_page":5,"next_offset":0,"sha256":"a".repeat(64)}),
                );
            }
            if row.record.source_id == "0" {
                assert_eq!(page, 5);
                assert_eq!(hash, "a".repeat(64));
            } else {
                assert_eq!(page, 1);
                assert!(hash.is_empty());
            }
            Ok(
                json!({"pages":[{"page":page,"start":0,"end":4,"text":"人工预算"}],"scanned_pages":[page],"empty_pages":[],"total_pages":page,"has_more":false,"sha256":"a".repeat(64)}),
            )
        })
    });
    let ctx = context(&path, reader);
    let tool = WechatTool(ctx.clone());
    let first = read(&tool, args()).await;
    assert_eq!(first["total_candidates"], 3);
    assert_eq!(first["documents"][0]["status"], "no_match_in_scanned_part");
    assert_eq!(first["search_coverage"]["attempted_records"], 1);
    assert_eq!(first["search_coverage"]["records_with_empty_pages"], 1);
    assert_eq!(
        read(&tool, args()).await["search_coverage"]["attempted_records"],
        1
    );
    let second = read(&tool, next(&first)).await;
    assert_eq!(second["documents"][0]["status"], "matched");
    assert_eq!(second["search_coverage"]["matched_records"], 1);
    assert_eq!(second["next_query"]["record_id"], "");
    assert_eq!(second["next_query"]["text"], "预算");
    let third = read(&tool, next(&second)).await;
    assert_eq!(third["search_coverage"]["attempted_records"], 2);
    assert_eq!(third["search_coverage"]["matched_records"], 2);
    let last = read(&tool, next(&third)).await;
    assert_eq!(last["documents"][0]["status"], "unavailable");
    assert_eq!(last["has_more"], false);
    assert_eq!(last["search_coverage"]["attempted_records"], 3);
    assert_eq!(last["search_coverage"]["unavailable_records"], 1);
    let result = ctx.result.lock().unwrap();
    assert_eq!(result.citations.len(), 3);
    assert!(!serde_json::to_string(&*result)
        .unwrap()
        .contains("PRIVATE_"));
}

#[tokio::test]
async fn host_scope_and_resume_filters_are_checked_before_opening_any_document() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    store.ingest(&[batch("first"), batch("second")]).unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    let ctx = context(
        &path,
        Arc::new(move |_, _, _, _, _| {
            count.fetch_add(1, Ordering::SeqCst);
            Box::pin(async {
                Ok(json!({"pages":[],"scanned_pages":[1],"empty_pages":[],"has_more":false}))
            })
        }),
    );
    let foreign = store
        .query(&Query {
            account_id: "second".into(),
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records
        .remove(0);
    let tool = WechatTool(ctx.clone());
    let bad = Arguments {
        record_id: foreign.id.clone(),
        before_id: foreign.id,
        before_at: foreign.record.occurred_at,
        document_hash: "a".repeat(64),
        page: 2,
        ..args()
    };
    assert!(tool.execute(bad).await.is_err());
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    ctx.result.lock().unwrap().scope = QueryScope {
        conversation_id: "room".into(),
        date_from: "2026-09-16T08:30:00Z".into(),
        date_until: "2026-09-16T09:30:00Z".into(),
    };
    let value = read(&tool, args()).await;
    assert_eq!(value["total_candidates"], 1);
    assert_eq!(value["has_more"], false);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(tool
        .execute(Arguments {
            conversation_id: "other-room".into(),
            ..args()
        })
        .await
        .is_err());
    let own = store
        .query(&Query {
            account_id: "first".into(),
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records
        .remove(0);
    assert!(tool
        .execute(Arguments {
            record_id: own.id.clone(),
            before_id: own.id,
            before_at: own.record.occurred_at,
            document_hash: "a".repeat(64),
            saved_only: true,
            page: 2,
            ..args()
        })
        .await
        .is_err());
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn cancellation_and_account_change_never_publish_unreadable_file_results() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    let mut store = Store::open(&path).unwrap();
    store.ingest(&[batch("first")]).unwrap();
    let mut ctx = context(
        &path,
        Arc::new(|_, _, _, _, _| Box::pin(async { Err("人工读取失败".into()) })),
    );
    let gates = Arc::new(AtomicUsize::new(0));
    ctx.gate = Arc::new(move || {
        let changed = gates.fetch_add(1, Ordering::SeqCst) > 0;
        Box::pin(async move {
            if changed {
                Err("账号变化".into())
            } else {
                Ok(())
            }
        })
    });
    assert!(WechatTool(ctx.clone()).execute(args()).await.is_err());
    assert!(ctx.result.lock().unwrap().blocks.is_empty());
    let token = CancellationToken::new();
    let signal = token.clone();
    let mut ctx = context(
        &path,
        Arc::new(move |_, _, _, _, _| {
            signal.cancel();
            Box::pin(async { Ok(json!({"pages":[],"has_more":false})) })
        }),
    );
    ctx.cancel = token;
    assert!(WechatTool(ctx.clone()).execute(args()).await.is_err());
    assert!(ctx.result.lock().unwrap().blocks.is_empty());
}

#[tokio::test]
async fn empty_ranges_and_missing_host_support_are_not_reported_as_body_misses() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("authored.db");
    Store::open(&path).unwrap();
    let ctx = context(
        &path,
        Arc::new(|_, _, _, _, _| Box::pin(async { panic!("empty range must not read a file") })),
    );
    let value = read(&WechatTool(ctx.clone()), args()).await;
    assert_eq!(value["total_candidates"], 0);
    assert_eq!(value["search_coverage"]["attempted_records"], 0);
    let mut no_host = ctx;
    no_host.documents = None;
    assert!(WechatTool(no_host).execute(args()).await.is_err());
}
