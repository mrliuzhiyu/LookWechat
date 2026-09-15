//! Local verification entry point: the same read-only collector and transactional Rust store.
//! Prints counts only. Pass application database, Python executable, collector entry paths.
use lookwechat_core::{Query, RecordBatch, Store};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    time::Instant,
};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if !(3..=4).contains(&args.len()) {
        return Err("Expected database, Python, collector paths, optional --full".into());
    }
    let start = Instant::now();
    let mut store = Store::open(&args[0])?;
    let mut command = Command::new(&args[1]);
    command
        .arg(&args[2])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn()?;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut input = child.stdin.take().ok_or("No input")?;
        let reader = BufReader::new(child.stdout.take().ok_or("No output")?);
        let cursors = if args.get(3).is_some_and(|s| s == "--full") {
            Default::default()
        } else {
            store.cursors()?
        };
        let method = if args.get(3).is_some_and(|s| s == "--visuals") {
            "restore_visuals"
        } else if args.get(3).is_some_and(|s|s=="--audio") {
            "restore_audio"
        } else {
            "sync_live"
        };
        writeln!(
            input,
            "{}",
            json!({"protocol_version":2,"id":"verify","method":method,"cursors":cursors,
                "visual_manifest":if method=="restore_visuals" {store.visual_manifest()?} else {Default::default()},
                "visual_targets":if method=="restore_visuals" {store.visual_targets()?} else {Vec::new()},"library_path":args[0]})
        )?;
        input.flush()?;
        let mut seq = 0;
        let mut written = 0;
        let mut scanned = 0;
        let mut batches = 0;
        for line in reader.lines() {
            let line = line?;
            if line.len() > 24_000_000 {
                return Err("Oversized response".into());
            }
            let event: Value = serde_json::from_str(&line)?;
            seq += 1;
            if event["protocol_version"] != 2 || event["id"] != "verify" || event["seq"] != seq {
                return Err("Protocol mismatch".into());
            }
            match event["event"].as_str() {
                Some("profiles") | Some("visual") | Some("audio") => {
                    if event["event"] == "profiles" {
                        store.ingest_profiles(&event["result"])?;
                    } else if event["event"]=="audio" {
                        store.persist_audio(&std::path::Path::new(&args[0]).parent().ok_or("No cache directory")?.join("assets"),&event["result"])?;
                        written+=1;
                    } else {
                        store.persist_visual(
                            &std::path::Path::new(&args[0])
                                .parent()
                                .ok_or("No cache directory")?
                                .join("assets"),
                            &event["result"],
                        )?;
                        written += 1;
                    }
                    writeln!(
                        input,
                        "{}",
                        json!({"protocol_version":2,"id":"verify","seq":seq,"ok":true})
                    )?;
                    input.flush()?;
                    if written > 0 && written % 200 == 0 {
                        println!("{}", json!({"visuals_written":written}));
                    }
                }
                Some("batch") => {
                    let batch: RecordBatch = serde_json::from_value(event["result"].clone())?;
                    scanned += batch.records.len();
                    written += store.ingest(&[batch])?.inserted;
                    batches += 1;
                    writeln!(
                        input,
                        "{}",
                        json!({"protocol_version":2,"id":"verify","seq":seq,"ok":true})
                    )?;
                    input.flush()?;
                    if batches % 200 == 0 {
                        println!(
                            "{}",
                            json!({"batches":batches,"scanned":scanned,"written":written})
                        );
                    }
                }
                Some("error") => {
                    println!(
                        "{}",
                        json!({"code":event["result"]["code"],"locations":event["result"]["locations"]})
                    );
                    return Err(event["result"]["message"]
                        .as_str()
                        .unwrap_or("Collector failed")
                        .to_string()
                        .into());
                }
                Some("end") => {
                    let q = Instant::now();
                    let page = store.query(&Query {
                        view: "materials".into(),
                        limit: 60,
                        ..Default::default()
                    })?;
                    println!(
                        "{}",
                        json!({"state":event["result"]["state"],"unavailable":event["result"]["unavailable"],"scanned":scanned,"written":written,"total":store.stats()?.total,"materials":page.total,"query_ms":q.elapsed().as_millis(),"elapsed_seconds":start.elapsed().as_secs()})
                    );
                    return Ok(());
                }
                Some("status") => {}
                _ => return Err("Unknown event".into()),
            }
        }
        Err("Collector ended before completion".into())
    })();
    let _ = child.kill();
    let _ = child.wait();
    result
}
