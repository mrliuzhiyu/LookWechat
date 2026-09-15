use lookwechat_core::{Query, RecordBatch, RecordInput, Store};
use serde_json::json;

fn batch(account: &str, count: usize) -> RecordBatch {
    RecordBatch {
        schema_version: 1,
        source: "wechat".into(),
        account_id: account.into(),
        stream_id: "authored".into(),
        cursor: None,
        records: (0..count)
            .map(|i| RecordInput {
                source_id: i.to_string(),
                conversation_id: format!("person-{i:05}"),
                conversation_name: format!("人工会话{i}"),
                kind: "text".into(),
                title: String::new(),
                text: "人工编写的讨论".into(),
                occurred_at: "2026-09-14T00:00:00Z".into(),
                url: None,
                saved: false,
                details: json!({"origin":"chat"}),
            })
            .collect(),
    }
}
#[test]
fn agent_paginates_beyond_ui_cap_without_other_accounts_or_writes() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("library.db");
    let mut writer = Store::open(&path).unwrap();
    writer
        .ingest(&[batch("first", 2002), batch("second", 10)])
        .unwrap();
    let reader = Store::open_read_only(&path).unwrap();
    let page = reader.agent_conversations("first", "", 2000).unwrap();
    assert_eq!(page["conversations"].as_array().unwrap().len(), 2);
    assert_eq!(page["has_more"], false);
    assert_eq!(
        reader.agent_conversations("second", "", 0).unwrap()["conversations"]
            .as_array()
            .unwrap()
            .len(),
        10
    );
    let id = reader
        .query(&Query {
            account_id: "first".into(),
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records[0]
        .id
        .clone();
    assert!(reader.set_saved(&id, true).is_err());
    writer.ingest(&[batch("third", 1)]).unwrap();
    assert_eq!(
        reader.agent_conversations("third", "", 0).unwrap()["conversations"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(reader.agent_conversations("", "", 0).is_err());
}
