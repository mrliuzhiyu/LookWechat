use lookwechat_core::{Query,RecordBatch,Store};
use serde_json::json;

fn batch(account:&str)->RecordBatch {
    serde_json::from_value(json!({"schema_version":1,"source":"wechat","account_id":account,"stream_id":"authored","records":[
        {"source_id":"1","conversation_id":"room","conversation_name":"人工测试群","kind":"text","title":"人工合同","text":"合同评审计划 ABC abc Ää 100%_ \"quoted\" OR NOT NEAR() 😀🐈🌲\n跨行内容","occurred_at":"2026-09-15T10:00:00Z","details":{"origin":"chat","sender":"人工成员"}},
        {"source_id":"2","conversation_id":"other","conversation_name":"另一个群","kind":"text","title":"","text":"合同评审计划","occurred_at":"2026-09-14T10:00:00Z","details":{"origin":"chat"}}
    ]})).unwrap()
}
#[test]
fn fts_keeps_literal_unicode_short_words_and_scope_semantics() {
    let dir=tempfile::tempdir().unwrap();let path=dir.path().join("authored.db");let mut store=Store::open(&path).unwrap();
    store.ingest(&[batch("first"),batch("second")]).unwrap();
    let db=rusqlite::Connection::open(&path).unwrap();
    for needle in ["合同","合","合同评审","ABC","abc","Ää","100%_","\"quoted\"","OR NOT","NEAR()","😀🐈🌲","🌲\n跨","missing","\" OR *","", "人工成员"] {
        let expected:u64=db.query_row("SELECT count(*) FROM record_index WHERE account_id='first' AND conversation_id='room' AND instr(lower(title||char(10)||body||char(10)||url||char(10)||conversation_name||char(10)||sender),lower(?1))>0",[needle],|r|r.get(0)).unwrap();
        let query=Query{text:needle.into(),account_id:"first".into(),conversation_id:"room".into(),source:"wechat".into(),..Default::default()};
        assert_eq!(store.query(&query).unwrap().total,expected,"literal mismatch");
    }
    let dated=Query{text:"合同评审".into(),account_id:"first".into(),date_from:"2026-09-15T00:00:00Z".into(),date_until:"2026-09-16T00:00:00Z".into(),..Default::default()};
    assert_eq!(store.query(&dated).unwrap().total,1);
    let mut update=batch("first");update.records[0].text="人工新版正文".into();store.ingest(&[update]).unwrap();
    assert_eq!(store.query(&dated).unwrap().total,0);
    assert_eq!(store.query(&Query{text:"新版正文".into(),account_id:"first".into(),..Default::default()}).unwrap().total,1);
    let plan:String=db.query_row("EXPLAIN QUERY PLAN SELECT rowid FROM record_fts WHERE record_fts MATCH '\"新版正文\"'",[],|r|r.get(3)).unwrap();
    assert!(plan.contains("VIRTUAL TABLE INDEX"));
    drop(db);drop(store);let reopened=Store::open(path).unwrap();assert_eq!(reopened.stats().unwrap().total,4);
}
#[test]
fn upgrading_v7_builds_fts_without_rewriting_records_or_bookmarks() {
    let dir=tempfile::tempdir().unwrap();let path=dir.path().join("authored.db");let mut store=Store::open(&path).unwrap();store.ingest(&[batch("first")]).unwrap();
    let id=store.query(&Query{text:"100%_".into(),..Default::default()}).unwrap().records[0].id.clone();store.set_saved(&id,true).unwrap();drop(store);
    let db=rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("DROP TRIGGER read_fts_insert; DROP TRIGGER read_fts_update; DROP TRIGGER read_fts_delete; DROP TABLE record_fts; PRAGMA user_version=7;").unwrap();drop(db);
    let reopened=Store::open(path).unwrap();assert!(reopened.get_record(&id).unwrap().saved);
    assert_eq!(reopened.query(&Query{text:"合同评审".into(),..Default::default()}).unwrap().total,2);
}
