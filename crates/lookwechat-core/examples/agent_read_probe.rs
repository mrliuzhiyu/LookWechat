//! Read-only local acceptance. stdin is an authenticated account/path request;
//! stdout contains aggregate metrics only, never identity, paths, or messages.
use lookwechat_core::{Query, Store};
use serde_json::{json, Value};
use std::io::Read;
fn main() {
    if inspect().is_err() {
        eprintln!("Local agent read probe failed (details suppressed)");
        std::process::exit(1);
    }
}
fn inspect() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    std::io::stdin().take(4096).read_to_string(&mut input)?;
    let request: Value = serde_json::from_str(&input)?;
    let account = request["account_id"].as_str().ok_or("account missing")?;
    if account.is_empty() {
        return Err("account empty".into());
    }
    let store = Store::open_read_only(request["library_path"].as_str().ok_or("path missing")?)?;
    let started = std::time::Instant::now();
    let conversations = store.agent_conversations(account, "", 0)?;
    let conversation_ms = started.elapsed().as_millis();
    let started = std::time::Instant::now();
    let mut page = store.query(&Query {
        source: "wechat".into(),
        account_id: account.into(),
        limit: 30,
        ..Default::default()
    })?;
    for row in &mut page.records {
        store.decorate(row)?;
    }
    let query_ms = started.elapsed().as_millis();
    println!(
        "{}",
        json!({"read_only":true,"account_scoped":true,"total_records":page.total,"sample_records":page.records.len(),"conversation_page":conversations["conversations"].as_array().map(Vec::len),"more_conversations":conversations["has_more"],"conversation_ms":conversation_ms,"query_ms":query_ms})
    );
    Ok(())
}
