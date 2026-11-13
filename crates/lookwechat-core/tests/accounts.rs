use lookwechat_core::{Query,RecordBatch,Store};
use serde_json::json;

fn batch(account:&str,text:&str)->RecordBatch {
    serde_json::from_value(json!({"schema_version":1,"source":"wechat","account_id":account,"stream_id":"authored","records":[{
        "source_id":"same-message","conversation_id":"same-contact","conversation_name":"人工联系人","kind":"text","title":"","text":text,"occurred_at":"2026-09-16T00:00:00Z","saved":true,"details":{"origin":"chat"}
    }]})).unwrap()
}

#[test]
fn account_listing_search_stats_and_exports_do_not_mix_matching_contact_ids(){
    let mut store=Store::memory().unwrap();
    store.ingest(&[batch("authored-a","甲的独有内容"),batch("authored-b","乙的独有内容")]).unwrap();
    let accounts=store.library_accounts().unwrap();assert_eq!(accounts.len(),2);
    assert!(accounts.iter().all(|a|a.records==1));
    assert_eq!(store.account_stats("authored-a").unwrap().total,1);
    assert_eq!(store.account_stats("unknown").unwrap().total,0);
    assert!(store.account_conversations("乙的独有",Some("authored-a")).unwrap().is_empty());
    let conversations=store.account_conversations("",Some("authored-b")).unwrap();
    assert_eq!(conversations.len(),1);assert_eq!(conversations[0].preview,"乙的独有内容");
    let query=Query{account_id:"authored-a".into(),source:"wechat".into(),limit:60,..Default::default()};
    assert_eq!(store.query(&query).unwrap().total,1);
    let export=store.export(&query,"markdown").unwrap();assert!(export.contains("甲的独有内容"));assert!(!export.contains("乙的独有内容"));
    assert_eq!(store.agent_account(Some("authored-b")).unwrap(),"authored-b");
    assert!(store.agent_account(Some("unknown")).is_err());
}

#[test]
fn identity_uses_only_own_profiles_and_valid_directory_suffix(){
    let mut store=Store::memory().unwrap();
    store.ingest(&[batch("wxid_authored_a123","人工消息"),batch("wxid_authored_extra","人工消息")]).unwrap();
    store.ingest_profiles(&json!({"account_id":"wxid_authored_a123","profiles":[{"username":"wxid_authored","name":"人工昵称","category":"private","avatar_key":lookwechat_core::visual_key("wxid_authored_a123","avatar/wxid_authored")}]})).unwrap();
    store.ingest_profiles(&json!({"account_id":"wxid_authored_extra","profiles":[{"username":"wxid_authored","name":"不可误配昵称","category":"private","avatar_key":lookwechat_core::visual_key("wxid_authored_extra","avatar/wxid_authored")}]})).unwrap();
    let accounts=store.library_accounts().unwrap();
    assert_eq!(accounts[0].name,"人工昵称");assert_eq!(accounts[1].name,"wxid_authored_extra");
    assert_eq!(store.library_account("another_account",0).unwrap().name,"another_account");
}
