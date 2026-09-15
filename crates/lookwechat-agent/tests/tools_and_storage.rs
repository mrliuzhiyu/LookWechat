use lookwechat_agent::{
    runtime::{RunContext, RunResult},
    storage::AgentStore,
    tools::{Arguments, WechatTool},
};
use lookwechat_core::{Query, RecordBatch, RecordInput, Store};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

fn batch(account: &str, body: &str) -> RecordBatch {
    RecordBatch {
        schema_version: 1,
        source: "wechat".into(),
        account_id: account.into(),
        stream_id: "authored".into(),
        cursor: None,
        records: vec![RecordInput {
            source_id: "1".into(),
            conversation_id: "room".into(),
            conversation_name: "人工测试群".into(),
            kind: "text".into(),
            title: String::new(),
            text: body.into(),
            occurred_at: "2026-09-14T08:00:00Z".into(),
            url: None,
            saved: false,
            details: json!({"origin":"chat","sender":"测试人","raw":{"secret":"AUTHORED_RAW_DO_NOT_SEND"},"attachments":[{"name":"测试.txt","locator":"PRIVATE_PATH_DO_NOT_SEND","size":12}]}),
        }],
    }
}

#[test]
fn offline_account_scope_requires_unique_imported_wechat_account() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("library.db");
    let mut store = Store::open(&path).unwrap();
    assert!(store.agent_account(None).is_err());
    let mut demo = batch("demo", "人工网页示例");
    demo.source = "demo".into();
    store.ingest(&[demo]).unwrap();
    assert!(store.agent_account(None).is_err());
    store.ingest(&[batch("first", "人工项目记录")]).unwrap();
    let reader = Store::open_read_only(&path).unwrap();
    assert_eq!(reader.agent_account(None).unwrap(), "first");
    assert_eq!(reader.agent_account(Some("first")).unwrap(), "first");
    assert!(reader.agent_account(Some("other_live")).is_err());
    store.ingest(&[batch("second", "另一个账号的人工记录")]).unwrap();
    assert!(reader.agent_account(None).is_err());
    assert_eq!(reader.agent_account(Some("second")).unwrap(), "second");
}
#[tokio::test]
async fn tools_enforce_account_and_project_only_safe_message_fields() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("library.db");
    let mut store = Store::open(&path).unwrap();
    store
        .ingest(&[
            batch("first", "明天提交人工报告"),
            batch("second", "OTHER_ACCOUNT_DO_NOT_SEND"),
        ])
        .unwrap();
    let other = store
        .query(&Query {
            account_id: "second".into(),
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records[0]
        .id
        .clone();
    let ctx = RunContext {
        path,
        account: "first".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let tool = WechatTool(ctx.clone());
    let output = tool
        .execute(Arguments {
            action: "search".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert!(output.contains("人工报告"));
    for forbidden in [
        "AUTHORED_RAW_DO_NOT_SEND",
        "PRIVATE_PATH_DO_NOT_SEND",
        "OTHER_ACCOUNT_DO_NOT_SEND",
    ] {
        assert!(!output.contains(forbidden));
    }
    let data: Value = serde_json::from_str(&output).unwrap();
    assert_eq!(data["total"], 1);
    let result = ctx.result.lock().unwrap().clone();
    assert_eq!(result.blocks.len(), 1);
    assert_eq!(result.blocks[0].data, data);
    let persisted = serde_json::to_string(&result).unwrap();
    assert!(!persisted.contains("PRIVATE_PATH_DO_NOT_SEND"));
    assert!(!persisted.contains("AUTHORED_RAW_DO_NOT_SEND"));
    let restored: RunResult = serde_json::from_str(&persisted).unwrap();
    assert_eq!(restored.blocks[0].data["total"], 1);
    let mut old_result = serde_json::to_value(&result).unwrap();
    old_result.as_object_mut().unwrap().remove("blocks");
    assert!(serde_json::from_value::<RunResult>(old_result).unwrap().blocks.is_empty());
    assert!(tool
        .execute(Arguments {
            action: "context".into(),
            record_id: other,
            ..Default::default()
        })
        .await
        .is_err());
    assert!(tool
        .execute(Arguments {
            action: "shell".into(),
            ..Default::default()
        })
        .await
        .is_err());
    let result = tool
        .execute(Arguments {
            action: "search".into(),
            date_from: "2026-09-15T00:00:00Z".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&result).unwrap()["total"], 0);
    ctx.cancel.cancel();
    assert!(tool
        .execute(Arguments {
            action: "write_report".into(),
            title: "test".into(),
            content: "text".into(),
            ..Default::default()
        })
        .await
        .is_err());
    assert!(ctx.result.lock().unwrap().artifacts.is_empty());
}
#[tokio::test]
async fn changed_account_gate_prevents_any_tool_read() {
    let ctx = RunContext {
        path: "does-not-exist.db".into(),
        account: "first".into(),
        gate: Arc::new(|| Box::pin(async { Err("账号已变化".into()) })),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let error = WechatTool(ctx)
        .execute(Arguments {
            action: "search".into(),
            ..Default::default()
        })
        .await
        .unwrap_err();
    assert_eq!(error, "账号已变化");
}

#[tokio::test]
async fn result_continuation_retains_filters_and_persists_without_raw_data() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("library.db");
    let mut store = Store::open(&path).unwrap();
    let mut authored = batch("first", "人工分页待办");
    let template = authored.records[0].clone();
    authored.records = (0..31).map(|i| {
        let mut row = template.clone(); row.source_id = i.to_string(); row.saved = true; row
    }).collect();
    store.ingest(&[authored, batch("second", "人工分页待办")]).unwrap();
    let ctx = RunContext { path, account: "first".into(), gate: Arc::new(|| Box::pin(async { Ok(()) })), events: Arc::new(|_| {}), cancel: CancellationToken::new(), result: Arc::new(Mutex::new(RunResult::running())) };
    let tool = WechatTool(ctx.clone());
    let first: Value = serde_json::from_str(&tool.execute(Arguments {
        action: "search".into(), text: "人工分页".into(), kind: "text".into(), saved_only: true,
        date_from: "2026-09-14T00:00:00Z".into(), date_until: "2026-09-15T00:00:00Z".into(),
        ..Default::default()
    }).await.unwrap()).unwrap();
    assert_eq!(first["records"].as_array().unwrap().len(), 30);
    assert_eq!(first["next_query"]["saved_only"], true);
    assert_eq!(first["next_query"]["text"], "人工分页");
    assert_eq!(first["next_query"]["date_until"], "2026-09-15T00:00:00Z");
    let next: Arguments = serde_json::from_value(first["next_query"].clone()).unwrap();
    let second: Value = serde_json::from_str(&tool.execute(next).await.unwrap()).unwrap();
    assert_eq!(second["records"].as_array().unwrap().len(), 1);
    assert_eq!(second["total"], 31);
    let last_id = &second["records"][0]["id"];
    assert!(first["records"].as_array().unwrap().iter().all(|r| &r["id"] != last_id));
    let mut history = AgentStore::open(temp.path().join("ai.db")).unwrap();
    let session = history.begin("authored-run", None, "first", "查找人工待办").unwrap();
    history.finish("authored-run", &ctx.result.lock().unwrap()).unwrap();
    let restored = history.turns(&session, "first").unwrap();
    assert_eq!(restored[0].result.blocks.len(), 2);
    let serialized = serde_json::to_string(&restored[0].result).unwrap();
    assert!(!serialized.contains("PRIVATE_PATH_DO_NOT_SEND"));
    assert!(!serialized.contains("AUTHORED_RAW_DO_NOT_SEND"));
}

#[tokio::test]
async fn long_message_reads_use_character_offsets_and_reports_are_persistable() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("library.db");
    let mut store = Store::open(&path).unwrap();
    let body = "人工长文🌿".repeat(1500);
    store.ingest(&[batch("first", &body)]).unwrap();
    let id = store
        .query(&Query {
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records[0]
        .id
        .clone();
    let ctx = RunContext {
        path,
        account: "first".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let tool = WechatTool(ctx.clone());
    let a: Value = serde_json::from_str(
        &tool
            .execute(Arguments {
                action: "read_message".into(),
                record_id: id.clone(),
                ..Default::default()
            })
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(a["next_offset"], 6000);
    let b: Value = serde_json::from_str(
        &tool
            .execute(Arguments {
                action: "read_message".into(),
                record_id: id,
                offset: 6000,
                ..Default::default()
            })
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        format!(
            "{}{}",
            a["record"]["text"].as_str().unwrap(),
            b["record"]["text"].as_str().unwrap()
        ),
        body
    );
    assert_eq!(b["has_more"], false);
    tool.execute(Arguments {
        action: "write_report".into(),
        title: "人工报告".into(),
        content: "# 人工报告\n\n完成测试".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    let mut db = AgentStore::open(temp.path().join("ai.db")).unwrap();
    let session = db.begin("run", None, "first", "生成文件").unwrap();
    let result = ctx.result.lock().unwrap().clone();
    db.finish("run", &result).unwrap();
    assert_eq!(
        db.artifact(&session, "run", &result.artifacts[0].id, "first")
            .unwrap()
            .content,
        "# 人工报告\n\n完成测试"
    );
    assert!(db
        .artifact(&session, "run", &result.artifacts[0].id, "second")
        .is_err());
}
#[test]
fn history_is_account_scoped_and_interrupted_runs_recover() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("ai.db");
    let mut db = AgentStore::open(&path).unwrap();
    let session = db.begin("run-a", None, "first", "人工测试问题").unwrap();
    assert!(db.turns(&session, "second").is_err());
    assert!(db.begin("bad", Some(&session), "second", "test").is_err());
    assert!(db.sessions("second").unwrap().is_empty());
    drop(db);
    let db = AgentStore::open(&path).unwrap();
    db.recover().unwrap();
    assert_eq!(
        db.turns(&session, "first").unwrap()[0].result.state,
        "interrupted"
    );
    assert!(db
        .settings_view()
        .unwrap()
        .settings
        .credential_id
        .is_empty());
}

#[cfg(windows)]
#[test]
fn system_credentials_roundtrip_and_never_serialize_password() {
    use lookwechat_agent::settings::SettingsInput;
    let db = AgentStore::open(":memory:").unwrap();
    let config = db
        .save_settings(SettingsInput {
            base_url: "https://example.com/v1".into(),
            model: "authored-model".into(),
            protocol: "chat_completions".into(),
            max_steps: 4,
            max_output_tokens: 512,
            api_key: Some("AUTHORED_EPHEMERAL_TEST_KEY".into()),
        })
        .unwrap();
    let stored = db.settings().unwrap();
    let key = stored.api_key();
    lookwechat_agent::settings::remove_key(&stored.credential_id);
    assert_eq!(key.unwrap(), "AUTHORED_EPHEMERAL_TEST_KEY");
    assert!(config.has_api_key);
    assert!(!serde_json::to_string(&config)
        .unwrap()
        .contains("AUTHORED_EPHEMERAL_TEST_KEY"));
    assert!(!serde_json::to_string(&stored)
        .unwrap()
        .contains("AUTHORED_EPHEMERAL_TEST_KEY"));
    assert!(db
        .save_settings(SettingsInput {
            base_url: "https://another.example.com/v1".into(),
            model: "authored-model".into(),
            protocol: "chat_completions".into(),
            max_steps: 4,
            max_output_tokens: 512,
            api_key: None
        })
        .is_err());
}
