use lookwechat_core::{Query, Store};
use serde_json::json;
use std::time::Instant;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("Expected database path")?;
    let store = Store::open(path)?;
    let start = Instant::now();
    let page = store.query(&Query {
        view: "materials".into(),
        limit: 60,
        ..Default::default()
    })?;
    let material_ms = start.elapsed().as_millis();
    let start = Instant::now();
    let conv = store.conversations("")?;
    let conversation_ms = start.elapsed().as_millis();
    let start = Instant::now();
    let searched = store.query(&Query {
        text: "文件".into(),
        view: "materials".into(),
        limit: 60,
        ..Default::default()
    })?;
    let search_ms = start.elapsed().as_millis();
    let start = Instant::now();
    let context = if let Some(r) = page
        .records
        .iter()
        .find(|r| r.record.details["origin"] == "chat")
    {
        store.context(&r.id)?.total
    } else {
        0
    };
    let context_ms = start.elapsed().as_millis();
    println!(
        "{}",
        json!({"total":store.stats()?.total,"materials":page.total,"conversations":conv.len(),"query_ms":material_ms,"conversations_ms":conversation_ms,"search_ms":search_ms,"search_matches":searched.total,"context_records":context,"context_ms":context_ms})
    );
    Ok(())
}
