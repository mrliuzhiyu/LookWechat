//! Local aggregate timings only: never print names, IDs, paths or message contents.
use lookwechat_core::{Query, Store};
use std::time::Instant;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args()
        .nth(1)
        .ok_or("database argument required")?;
    let start = Instant::now();
    let store = Store::open(path)?;
    println!("open_ms={}", start.elapsed().as_millis());
    for run in 1..=3 {
        let start = Instant::now();
        let conversations = store.conversations("")?;
        let list_ms = start.elapsed().as_millis();
        let person = conversations
            .iter()
            .find(|c| c.category == "private")
            .ok_or("no personal conversations")?;
        let start = Instant::now();
        let mut page = store.query(&Query {
            view: "chats".into(),
            origin: "chat".into(),
            category: "private".into(),
            account_id: person.account_id.clone(),
            conversation_id: person.conversation_id.clone(),
            limit: 60,
            ..Default::default()
        })?;
        for row in &mut page.records {
            store.decorate(row)?;
        }
        let messages_ms = start.elapsed().as_millis();
        let start = Instant::now();
        let stats = store.stats()?;
        println!("run={run} records={} conversations={} list_ms={list_ms} messages_ms={messages_ms} stats_ms={}", stats.total, conversations.len(), start.elapsed().as_millis());
    }
    Ok(())
}
