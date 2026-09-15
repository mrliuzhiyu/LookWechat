use lookwechat_core::{visual_key, Query, RecordBatch, Store};
use serde_json::json;
#[test]
fn unrecognized_cache_is_checkpointed_without_becoming_a_readable_image() {
    let store = Store::memory().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let key = visual_key("synthetic", "cache/unknown");
    store.persist_visual(directory.path(),&json!({"key":key,"account_id":"synthetic","locator":"cache/unknown","signature":"12:123","status":"unavailable","failure_kind":"unrecognized_cache"})).unwrap();
    assert_eq!(
        store.visual_manifest().unwrap()[&key],
        "unrecognized-v1:12:123"
    );
    assert!(store.visual("synthetic", "cache/unknown").unwrap().unwrap()["preview_path"].is_null());
}
#[test]
fn avatars_are_scoped_and_deleted_cache_is_recovered() {
    let mut store = Store::memory().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let key = visual_key("synthetic", "avatar/person");
    let image="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=";
    let visual = json!({"key":key,"account_id":"synthetic","locator":"avatar/person","signature":"v1","status":"ready","data":image,"thumb_data":image,"extension":"png"});
    store.persist_visual(directory.path(), &visual).unwrap();
    store.ingest_profiles(&json!({"account_id":"synthetic","profiles":[{"username":"person","name":"人工联系人","category":"private","avatar_key":key}]})).unwrap();
    assert!(store.profile("synthetic", "person").unwrap()["avatar_path"].is_string());
    assert!(store.profile("another", "person").unwrap()["avatar_path"].is_null());
    assert_eq!(store.visual_manifest().unwrap().len(), 1);
    let path = store.profile("synthetic", "person").unwrap()["avatar_path"]
        .as_str()
        .unwrap()
        .to_string();
    std::fs::remove_file(path).unwrap();
    assert!(store.visual_manifest().unwrap().is_empty());
    let mut invalid = visual;
    invalid["key"] = json!("../escape");
    assert!(store.persist_visual(directory.path(), &invalid).is_err());
}
#[test]
fn source_category_filters_records_and_preserves_identity() {
    let mut store = Store::memory().unwrap();
    let mut batch: RecordBatch =
        serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    batch.source = "wechat".into();
    batch.account_id = "synthetic".into();
    batch.records.truncate(1);
    batch.records[0].conversation_id = "group@chatroom".into();
    store.ingest(&[batch]).unwrap();
    store.ingest_profiles(&json!({"account_id":"synthetic","profiles":[{"username":"group@chatroom","name":"人工群聊","category":"group","avatar_key":visual_key("synthetic","avatar/group@chatroom")}]})).unwrap();
    assert_eq!(
        store
            .query(&Query {
                category: "group".into(),
                limit: 60,
                ..Default::default()
            })
            .unwrap()
            .total,
        1
    );
    assert_eq!(
        store
            .query(&Query {
                category: "private".into(),
                limit: 60,
                ..Default::default()
            })
            .unwrap()
            .total,
        0
    );
}

#[test]
fn historical_prefix_and_group_names_are_decorated_without_changing_raw() {
    let mut store=Store::memory().unwrap();
    let mut batch: RecordBatch=serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    batch.source="wechat".into();batch.account_id="synthetic".into();batch.records.truncate(1);
    batch.records[0].conversation_id="room@chatroom".into();
    batch.records[0].text="sender:\n人工正文".into();
    batch.records[0].details=json!({"sender_id":"sender","raw":{"_sender":"sender","message_content":"sender:\n人工正文"}});
    store.ingest(&[batch]).unwrap();
    store.ingest_profiles(&json!({"account_id":"synthetic","profiles":[{"username":"sender","name":"全局昵称","remark":"","category":"private","avatar_key":visual_key("synthetic","avatar/sender")},{"username":"sender","room_id":"room@chatroom","name":"群内昵称"}]})).unwrap();
    let mut row=store.query(&Query{limit:60,..Default::default()}).unwrap().records.remove(0);
    store.decorate(&mut row).unwrap();
    assert_eq!(row.record.text,"人工正文");assert_eq!(row.record.details["sender"],"群内昵称");
    assert_eq!(row.record.details["raw"]["message_content"],"sender:\n人工正文");
    let stored=store.query(&Query{limit:60,..Default::default()}).unwrap().records.remove(0);
    assert_eq!(stored.record.text,"sender:\n人工正文");
    store.ingest_profiles(&json!({"account_id":"synthetic","profiles":[{"username":"sender","name":"备注名字","remark":"备注名字","category":"private","avatar_key":visual_key("synthetic","avatar/sender")}]})).unwrap();
    store.decorate(&mut row).unwrap();assert_eq!(row.record.details["sender"],"备注名字");
    row.record.conversation_id="another@chatroom".into();store.decorate(&mut row).unwrap();assert_eq!(row.record.details["sender"],"备注名字");
}
