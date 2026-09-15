use lookwechat_core::{Query, RecordBatch, Store};
use serde_json::json;
fn batch() -> RecordBatch {
    serde_json::from_value(json!({"schema_version":1,"source":"wechat","account_id":"synthetic","stream_id":"messages","cursor":10,"records":[
    {"source_id":"1","conversation_id":"room","conversation_name":"人工会话","kind":"text","title":"普通聊天","text":"hello","occurred_at":"2026-01-01T00:00:00Z","details":{"origin":"chat","raw":{"server_id":"9223372036854775806"}}},
    {"source_id":"2","conversation_id":"room","conversation_name":"人工会话","kind":"image","title":"图片","text":"图片","occurred_at":"2026-01-01T00:01:00Z","details":{"origin":"chat","asset_key":"resource-a"}},
    {"source_id":"3","conversation_id":"room2","conversation_name":"人工会话二","kind":"image","title":"图片","text":"图片","occurred_at":"2026-01-01T00:02:00Z","details":{"origin":"chat","asset_key":"resource-a"}},
    {"source_id":"4","conversation_id":"favorite","conversation_name":"微信收藏","kind":"text","title":"微信收藏","text":"收藏正文","occurred_at":"2026-01-01T00:03:00Z","details":{"origin":"favorite","source_saved":true}}
]})).unwrap()
}
#[test]
fn materials_merge_assets_but_preserve_all_sources_and_chat_context() {
    let mut store = Store::memory().unwrap();
    store.ingest(&[batch()]).unwrap();
    let materials = store
        .query(&Query {
            view: "materials".into(),
            limit: 60,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(materials.total, 2);
    let image = materials
        .records
        .iter()
        .find(|r| r.record.kind == "image")
        .unwrap();
    assert_eq!(image.record.details["occurrences"], 2);
    assert_eq!(store.asset_sources(&image.id).unwrap().total, 2);
    assert_eq!(store.stats().unwrap().total, 4);
    let anchor = store
        .query(&Query {
            conversation_id: "room".into(),
            limit: 60,
            ..Default::default()
        })
        .unwrap()
        .records[0]
        .id
        .clone();
    let mut other = batch();
    other.account_id = "other".into();
    store.ingest(&[other]).unwrap();
    assert_eq!(store.context(&anchor).unwrap().total, 2);
    let mut other_source = batch();
    other_source.source = "demo".into();
    store.ingest(&[other_source]).unwrap();
    assert_eq!(store.context(&anchor).unwrap().total, 2);
}
#[test]
fn replay_updates_raw_without_overwriting_local_bookmark_or_source_favorite() {
    let mut store = Store::memory().unwrap();
    let mut data = batch();
    store.ingest(&[data.clone()]).unwrap();
    let page = store
        .query(&Query {
            limit: 60,
            ..Default::default()
        })
        .unwrap();
    let record = page
        .records
        .iter()
        .find(|r| r.record.source_id == "1")
        .unwrap();
    store.set_saved(&record.id, true).unwrap();
    data.records[0].text = "updated".into();
    data.records[0].details["raw"]["change"] = json!("retained");
    store.ingest(&[data]).unwrap();
    assert!(store.get_record(&record.id).unwrap().saved);
    assert_eq!(store.get_record(&record.id).unwrap().record.text, "updated");
    let saved = store
        .query(&Query {
            saved_only: true,
            limit: 60,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(saved.total, 2);
    let favorite = saved
        .records
        .iter()
        .find(|r| r.record.details["source_saved"] == true)
        .unwrap();
    store.set_saved(&favorite.id, false).unwrap();
    assert_eq!(
        store
            .query(&Query {
                saved_only: true,
                limit: 60,
                ..Default::default()
            })
            .unwrap()
            .total,
        2
    );
    assert_eq!(store.cursors().unwrap()["synthetic|messages"], 10);
}

#[test]
fn upgrading_v2_builds_read_index_without_losing_payload_or_bookmarks() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("legacy.sqlite3");
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute_batch(include_str!("../migrations/001_initial.sql"))
        .unwrap();
    connection
        .execute_batch(include_str!("../migrations/002_library.sql"))
        .unwrap();
    let record = &batch().records[0];
    connection.execute("INSERT INTO records VALUES('synthetic-id','wechat','synthetic','messages','1','room','text','普通聊天','hello','2026-01-01T00:00:00.000Z',?1,1)",[serde_json::to_string(record).unwrap()]).unwrap();
    drop(connection);
    let store = Store::open(&path).unwrap();
    assert_eq!(
        store
            .query(&Query {
                saved_only: true,
                limit: 60,
                ..Default::default()
            })
            .unwrap()
            .total,
        1
    );
    assert_eq!(
        store.get_record("synthetic-id").unwrap().record.details["raw"]["server_id"],
        "9223372036854775806"
    );
    store.set_saved("synthetic-id", false).unwrap();
    assert_eq!(
        store
            .query(&Query {
                saved_only: true,
                limit: 60,
                ..Default::default()
            })
            .unwrap()
            .total,
        0
    );
}

#[test]
fn indexed_chat_queries_keep_search_scope_pagination_and_message_copies() {
    let mut store = Store::memory().unwrap();
    store.ingest(&[batch()]).unwrap();
    let mut other = batch();
    other.account_id = "other-account".into();
    store.ingest(&[other]).unwrap();
    assert_eq!(store.conversations("").unwrap().len(), 4);
    let found = store.conversations("hello").unwrap();
    assert_eq!(found.len(), 2);
    assert!(found.iter().all(|c| c.count == 2));
    let query = Query {
        account_id: "synthetic".into(),
        conversation_id: "room".into(),
        origin: "chat".into(),
        view: "chats".into(),
        limit: 1,
        ..Default::default()
    };
    let first = store.query(&query).unwrap();
    assert_eq!(first.total, 2);
    assert_eq!(first.records[0].record.source_id, "2");
    assert_eq!(first.records[0].record.details["occurrences"], 1);
    let second = store
        .query(&Query {
            offset: 1,
            ..query.clone()
        })
        .unwrap();
    assert_eq!(second.records[0].record.source_id, "1");
    assert_eq!(
        store
            .query(&Query {
                text: "hello".into(),
                ..query.clone()
            })
            .unwrap()
            .total,
        1
    );
    assert_eq!(
        store
            .query(&Query {
                kind: "image".into(),
                ..query
            })
            .unwrap()
            .total,
        1
    );
}
