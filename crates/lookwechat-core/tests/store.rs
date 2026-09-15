use lookwechat_core::{Archive, Query, RecordBatch, Store};

fn sample() -> RecordBatch {
    let mut batch: RecordBatch =
        serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    for record in &mut batch.records {
        record.saved = false;
    }
    batch
}
fn all() -> Query {
    Query {
        limit: 100,
        ..Default::default()
    }
}

#[test]
fn fast_ingest_keeps_restored_metadata_and_advances_only_committed_cursors() {
    let mut db = Store::memory().unwrap();
    let mut full = sample();
    full.source = "wechat".into();
    full.cursor = Some(10);
    full.records.truncate(1);
    full.records[0].details = serde_json::json!({"attachments":[{"locator":"msg/authored.png"}]});
    db.ingest(&[full.clone()]).unwrap();
    let mut fast = full.clone();
    fast.cursor = Some(11);
    fast.records[0].details = serde_json::json!({});
    assert_eq!(db.ingest_new(&[fast]).unwrap().inserted, 0);
    assert!(db.query(&all()).unwrap().records[0].record.details["attachments"].is_array());
    assert_eq!(
        db.cursor(&full.source, &full.account_id, &full.stream_id)
            .unwrap(),
        Some(10)
    );
    let stream = format!("{}|{}", full.account_id, full.stream_id);
    assert_eq!(db.watch_cursors().unwrap()[&stream], 11);
    assert_eq!(db.cursors().unwrap()[&stream], 10);
    full.records[0].source_id = "new-authored".into();
    full.cursor = Some(12);
    assert_eq!(db.ingest_new(&[full.clone()]).unwrap().inserted, 1);
    assert_eq!(db.stats().unwrap().total, 2);
    full.records[0].details = serde_json::json!({"attachments":[{"locator":"msg/authored-later.pdf"}]});
    assert_eq!(db.ingest(&[full]).unwrap().inserted, 1);
    assert_eq!(db.cursors().unwrap()[&stream], 12);
}

#[test]
fn replay_preserves_favorites_and_isolates_account_and_stream() {
    let mut db = Store::memory().unwrap();
    let mut batch = sample();
    let n = batch.records.len();
    assert_eq!(db.ingest(&[batch.clone()]).unwrap().inserted, n);
    let id = db.query(&all()).unwrap().records[0].id.clone();
    db.set_saved(&id, true).unwrap();
    assert_eq!(db.ingest(&[batch.clone()]).unwrap().duplicates, n);
    assert_eq!(db.stats().unwrap().saved, 1);
    batch.account_id = "second".into();
    assert_eq!(db.ingest(&[batch.clone()]).unwrap().inserted, n);
    batch.stream_id = "second-shard".into();
    assert_eq!(db.ingest(&[batch]).unwrap().inserted, n);
}

#[test]
fn invalid_later_batch_never_commits_records_or_cursor() {
    let mut db = Store::memory().unwrap();
    let mut valid = sample();
    valid.cursor = Some(100);
    let mut invalid = sample();
    invalid.records[0].url = Some("javascript:alert(1)".into());
    assert!(db.ingest(&[valid.clone(), invalid]).is_err());
    assert_eq!(db.stats().unwrap().total, 0);
    assert_eq!(
        db.cursor(&valid.source, &valid.account_id, &valid.stream_id)
            .unwrap(),
        None
    );
    db.ingest(&[valid.clone()]).unwrap();
    valid.cursor = Some(20);
    db.ingest(&[valid.clone()]).unwrap();
    assert_eq!(
        db.cursor(&valid.source, &valid.account_id, &valid.stream_id)
            .unwrap(),
        Some(100)
    );
}

#[test]
fn search_chinese_literal_characters_and_export_roundtrip() {
    let mut db = Store::memory().unwrap();
    let mut batch = sample();
    batch.records[0].title = "中文 %_ 查询 <script>".into();
    batch.records[0].saved = true;
    db.ingest(&[batch]).unwrap();
    for text in ["中文", "%_", "<script>", "example.com/reading"] {
        assert_eq!(
            db.query(&Query {
                text: text.into(),
                ..all()
            })
            .unwrap()
            .total,
            1
        );
    }
    let archive: Archive = serde_json::from_str(&db.export(&all(), "json").unwrap()).unwrap();
    let mut restored = Store::memory().unwrap();
    restored.ingest(&archive.batches).unwrap();
    assert_eq!(restored.stats().unwrap().total, db.stats().unwrap().total);
    assert_eq!(restored.stats().unwrap().saved, 1);
    assert!(!db.export(&all(), "markdown").unwrap().contains("<script>"));
}

#[test]
fn reopening_keeps_records_and_timestamp_sort_is_chronological() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("records.sqlite3");
    let mut batch = sample();
    batch.records.truncate(2);
    batch.records[0].occurred_at = "2026-09-10T10:00:00+08:00".into();
    batch.records[1].occurred_at = "2026-09-10T03:00:00Z".into();
    {
        Store::open(&path)
            .unwrap()
            .ingest(&[batch.clone()])
            .unwrap();
    }
    let db = Store::open(&path).unwrap();
    assert_eq!(
        db.query(&all()).unwrap().records[0].record.source_id,
        batch.records[1].source_id
    );
    assert_eq!(
        db.query(&Query {
            limit: 1,
            offset: 1,
            ..Default::default()
        })
        .unwrap()
        .records
        .len(),
        1
    );
}
