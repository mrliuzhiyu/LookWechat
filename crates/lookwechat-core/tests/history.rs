use lookwechat_core::{Query, RecordBatch, Store};
use std::collections::BTreeSet;

#[test]
fn history_cursor_survives_new_messages_and_same_second_ties() {
    let mut db=Store::memory().unwrap();
    let mut batch:RecordBatch=serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    let example=batch.records[0].clone();
    batch.records=(0..150).map(|i| {
        let mut row=example.clone();row.source_id=format!("authored-{i}");
        row.occurred_at="2026-09-11T01:00:00Z".into();row
    }).collect();
    db.ingest(&[batch.clone()]).unwrap();
    let mut query=Query{view:"chats".into(),account_id:batch.account_id.clone(),conversation_id:example.conversation_id.clone(),limit:17,..Default::default()};
    let initial=db.query(&Query{limit:1000,..query.clone()}).unwrap();
    let expected:BTreeSet<_>=initial.records.iter().map(|r|r.id.clone()).collect();
    let mut page=db.query(&query).unwrap();
    let mut seen=Vec::new();
    // These arrive after the first page; offset-based history would shift.
    let mut new=example.clone();new.source_id="authored-live".into();new.occurred_at="2026-09-11T02:00:00Z".into();
    batch.records=vec![new];db.ingest(&[batch]).unwrap();
    while !page.records.is_empty(){
        let last=page.records.last().unwrap();query.before_at=last.record.occurred_at.clone();query.before_id=last.id.clone();
        seen.extend(page.records.into_iter().map(|r|r.id));page=db.query(&query).unwrap();
    }
    assert_eq!(seen.len(),150);assert_eq!(seen.into_iter().collect::<BTreeSet<_>>(),expected);
    query.account_id="different-account".into();assert!(db.query(&query).unwrap().records.is_empty());
    query.account_id=initial.records[0].account_id.clone();query.date_from="2026-09-11T01:30:00Z".into();
    assert!(db.query(&query).unwrap().records.is_empty());
    query.before_at="invalid".into();assert!(db.query(&query).is_err());
}

#[test]
fn material_cursor_runs_after_dedup_and_preserves_unknown_dates() {
    let mut db=Store::memory().unwrap();
    let mut batch:RecordBatch=serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    let example=batch.records[0].clone();
    batch.records=(0..75).flat_map(|i| (0..2).map({let example=example.clone();move |copy| {
        let mut row=example.clone();row.source_id=format!("authored-image-{i}-{copy}");row.kind="image".into();
        row.occurred_at=if i==74 {"1970-01-01T00:00:00Z"}else{"2026-09-14T00:00:00Z"}.into();
        row.details=serde_json::json!({"origin":"chat","asset_key":format!("image-{i}"),"timestamp_known":i!=74});row
    }})).collect();
    db.ingest(&[batch]).unwrap();
    let mut query=Query{view:"materials".into(),kind:"image".into(),limit:13,..Default::default()};
    let mut seen=BTreeSet::new();let mut count=0;
    loop {
        let page=db.query(&query).unwrap();assert_eq!(page.total,75);
        if page.records.is_empty(){break;}
        let last=page.records.last().unwrap();query.before_at=last.record.occurred_at.clone();query.before_id=last.id.clone();
        for row in page.records {count+=1;assert!(seen.insert(row.record.details["asset_key"].as_str().unwrap().to_owned()));assert_eq!(row.record.details["occurrences"],2);}
    }
    assert_eq!(count,75);assert!(seen.contains("image-74"));
}
