use lookwechat_core::{Store,RecordBatch,Query};
use serde_json::{json,Value};
use base64::Engine;
#[test]
fn voice_cache_requires_stored_account_and_wav_then_commits_manifest_last() {
    let mut store=Store::memory().unwrap();let dir=tempfile::tempdir().unwrap();
    let mut batch:RecordBatch=serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    batch.source="wechat".into();batch.records.truncate(1);batch.records[0].kind="audio".into();
    let account=batch.account_id.clone();store.ingest(&[batch]).unwrap();
    let id=store.query(&Query{limit:1,..Default::default()}).unwrap().records[0].id.clone();
    let bytes=include_bytes!("../../../fixtures/playback/synthetic.wav");
    let mut event=json!({"record_id":id,"account_id":"other","extension":"wav","mime":"audio/wav","duration":3,"data":base64::engine::general_purpose::STANDARD.encode(bytes)});
    assert!(store.persist_audio(dir.path(),&event).is_err());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(),0);
    event["account_id"]=json!(account);store.persist_audio(dir.path(),&event).unwrap();
    let paths=std::fs::read_dir(dir.path()).unwrap().map(|e|e.unwrap().path()).collect::<Vec<_>>();
    let manifest:Value=serde_json::from_slice(&std::fs::read(paths.iter().find(|p|p.extension().unwrap()=="json").unwrap()).unwrap()).unwrap();
    assert_eq!(manifest["size"],bytes.len());
    assert_eq!(std::fs::read(manifest["path"].as_str().unwrap()).unwrap(),bytes);
    event["data"]=json!("YWJj");assert!(store.persist_audio(dir.path(),&event).is_err());
    assert_eq!(std::fs::read(manifest["path"].as_str().unwrap()).unwrap(),bytes);
}
