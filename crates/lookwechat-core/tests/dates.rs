use lookwechat_core::{Query, RecordBatch, Store};
use serde_json::json;

fn data() -> RecordBatch {
    serde_json::from_value(json!({"schema_version":1,"source":"wechat","account_id":"synthetic","stream_id":"dates","records":[
        {"source_id":"before","conversation_id":"person","conversation_name":"人工联系人","kind":"image","title":"昨日","text":"","occurred_at":"2026-09-07T15:59:59Z","details":{"origin":"chat","asset_key":"same"}},
        {"source_id":"start","conversation_id":"person","conversation_name":"人工联系人","kind":"image","title":"今日零点","text":"","occurred_at":"2026-09-07T16:00:00Z","details":{"origin":"chat","asset_key":"same"}},
        {"source_id":"end","conversation_id":"person","conversation_name":"人工联系人","kind":"text","title":"次日零点","text":"","occurred_at":"2026-09-08T16:00:00Z","details":{"origin":"chat"}},
        {"source_id":"unknown","conversation_id":"person","conversation_name":"人工联系人","kind":"image","title":"未知时间","text":"","occurred_at":"2026-09-07T16:30:00Z","details":{"origin":"chat","timestamp_known":false}}
    ]})).unwrap()
}

#[test]
fn dates_use_half_open_utc_bounds_and_never_mix_accounts_or_unknown_time() {
    let mut db = Store::memory().unwrap();
    db.ingest(&[data()]).unwrap();
    let mut other = data();
    other.account_id = "another-account".into();
    db.ingest(&[other]).unwrap();
    let q = Query {
        view: "chats".into(),
        origin: "chat".into(),
        account_id: "synthetic".into(),
        conversation_id: "person".into(),
        date_from: "2026-09-08T00:00:00+08:00".into(),
        date_until: "2026-09-09T00:00:00+08:00".into(),
        limit: 60,
        ..Default::default()
    };
    let page = db.query(&q).unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.records[0].record.source_id, "start");
    let buckets = db.date_buckets(&q).unwrap();
    assert_eq!(buckets.iter().map(|b| b.count).sum::<u64>(), 4);
    assert_eq!(buckets.iter().find(|b| b.day.is_empty()).unwrap().count, 1);
    assert!(db
        .date_buckets(&Query {
            view: "chats".into(),
            ..Default::default()
        })
        .unwrap()
        .is_empty());
    assert!(db
        .query(&Query {
            date_from: "invalid".into(),
            ..q.clone()
        })
        .is_err());
    assert!(db
        .query(&Query {
            date_until: q.date_from.clone(),
            ..q.clone()
        })
        .is_err());
    let unknown = db
        .query(&Query {
            date_from: String::new(),
            date_until: String::new(),
            unknown_time: true,
            ..q
        })
        .unwrap();
    assert_eq!(unknown.total, 1);
    assert_eq!(unknown.records[0].record.source_id, "unknown");
}

#[test]
fn album_dates_count_representative_assets_and_replay_updates_known_time() {
    let mut db = Store::memory().unwrap();
    let mut batch = data();
    db.ingest(&[batch.clone()]).unwrap();
    let q = Query {
        view: "materials".into(),
        kind: "image".into(),
        limit: 1,
        ..Default::default()
    };
    assert_eq!(db.query(&q).unwrap().total, 2);
    assert_eq!(
        db.date_buckets(&q)
            .unwrap()
            .iter()
            .map(|b| b.count)
            .sum::<u64>(),
        2
    );
    // The older occurrence must not reappear in another month/date bucket.
    assert_eq!(
        db.query(&Query {
            date_until: "2026-09-07T16:00:00Z".into(),
            ..q.clone()
        })
        .unwrap()
        .total,
        0
    );
    assert_eq!(
        db.query(&Query {
            offset: 1,
            ..q.clone()
        })
        .unwrap()
        .records
        .len(),
        1
    );
    batch.records[3].details["timestamp_known"] = json!(true);
    db.ingest(&[batch]).unwrap();
    assert!(db
        .date_buckets(&q)
        .unwrap()
        .iter()
        .all(|b| !b.day.is_empty()));
}
