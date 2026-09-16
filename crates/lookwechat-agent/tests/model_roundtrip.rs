//! Real HTTP/SSE through the pinned Rig provider/runtime, using ONLY authored data.
use lookwechat_agent::{
    runtime::{self, RunContext, RunResult},
    settings::ModelSettings,
};
use lookwechat_core::{Query, RecordBatch, RecordInput, Store};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use tokio_util::sync::CancellationToken;

type Requests = Arc<Mutex<Vec<(String, Value)>>>;
async fn mock_server(responses: Vec<String>) -> (String, Requests, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let requests: Requests = Default::default();
    let captured = requests.clone();
    let handle = tokio::spawn(async move {
        for body in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            let mut buf = [0u8; 4096];
            let (end, length) = loop {
                let n = socket.read(&mut buf).await.unwrap();
                if n == 0 {
                    return;
                }
                data.extend_from_slice(&buf[..n]);
                if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&data[..end]).to_lowercase();
                    let length: usize = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:").map(str::trim))
                        .unwrap()
                        .parse()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while data.len() < end + length {
                let n = socket.read(&mut buf).await.unwrap();
                if n == 0 {
                    return;
                }
                data.extend_from_slice(&buf[..n]);
            }
            let line = String::from_utf8_lossy(&data[..end])
                .lines()
                .next()
                .unwrap()
                .to_string();
            captured.lock().unwrap().push((
                line,
                serde_json::from_slice(&data[end..end + length]).unwrap(),
            ));
            let header=format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());
            socket.write_all(header.as_bytes()).await.unwrap();
            socket.write_all(body.as_bytes()).await.unwrap();
            socket.shutdown().await.unwrap();
        }
    });
    (format!("http://{address}/v1"), requests, handle)
}
fn chunk(delta: Value, finish: Value) -> String {
    format!(
        "data: {}\n\n",
        json!({"id":"chatcmpl-authored","object":"chat.completion.chunk","created":1,"model":"authored-model","choices":[{"index":0,"delta":delta,"finish_reason":finish}]})
    )
}
fn tool_stream(name: &str, args: Value) -> String {
    chunk(
        json!({"role":"assistant","tool_calls":[{"index":0,"id":"call_authored","type":"function","function":{"name":name,"arguments":args.to_string()}}]}),
        Value::Null,
    ) + &chunk(json!({}), json!("tool_calls"))
        + "data: [DONE]\n\n"
}
fn text_stream(text: &str) -> String {
    chunk(json!({"role":"assistant","content":text}), Value::Null)
        + &chunk(json!({}), json!("stop"))
        + "data: [DONE]\n\n"
}
fn setup(path: &std::path::Path) -> String {
    let mut store = Store::open(path).unwrap();
    store.ingest(&[RecordBatch{schema_version:1,source:"wechat".into(),account_id:"authored_account".into(),stream_id:"authored".into(),cursor:None,
        records:vec![RecordInput{source_id:"1".into(),conversation_id:"authored_group".into(),conversation_name:"人工项目群".into(),kind:"text".into(),title:String::new(),text:"请在周五完成测试报告".into(),occurred_at:"2026-09-14T08:00:00Z".into(),url:None,saved:false,details:json!({"sender":"人工成员","raw":{"hidden":"RAW_FIELD_MUST_NOT_REACH_MODEL"}})}]}]).unwrap();
    store
        .query(&Query {
            limit: 1,
            ..Default::default()
        })
        .unwrap()
        .records[0]
        .id
        .clone()
}
#[tokio::test]
async fn streamed_agent_reads_sqlite_returns_citations_and_completes_tool_roundtrip() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("source.db");
    let id = setup(&path);
    let answer = format!("周五完成测试报告。[[record:{id}]]");
    let (url, requests, server) = mock_server(vec![
        tool_stream("wechat_library", json!({"action":"search","text":"报告"})),
        text_stream(&answer),
    ])
    .await;
    let gates = Arc::new(AtomicUsize::new(0));
    let calls = gates.clone();
    let ctx = RunContext { documents: None,
        path,
        account: "authored_account".into(),
        gate: Arc::new(move || {
            let calls = calls.clone();
            Box::pin(async move {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
        }),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let settings = ModelSettings {
        base_url: url,
        model: "authored-model".into(),
        ..Default::default()
    };
    let result = runtime::run(
        settings,
        "authored-api-key".into(),
        "找报告待办".into(),
        vec![],
        ctx,
    )
    .await;
    server.abort();
    assert_eq!(result.state, "completed", "{:?}", result.error);
    assert_eq!(result.text, answer);
    assert_eq!(result.citations[0].id, id);
    assert!(gates.load(Ordering::SeqCst) >= 3);
    let captured = requests.lock().unwrap();
    assert_eq!(captured.len(), 2);
    assert!(captured[0].0.contains("/v1/chat/completions"));
    let second = captured[1].1.to_string();
    assert!(second.contains("请在周五完成测试报告"));
    assert!(!second.contains("RAW_FIELD_MUST_NOT_REACH_MODEL"));
    assert!(captured[1].1["messages"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["role"] == "tool" && m["tool_call_id"] == "call_authored"));
}
#[tokio::test]
async fn connection_test_checks_actual_tool_return_without_reading_wechat() {
    let (url, requests, server) = mock_server(vec![
        tool_stream("connection_ping", json!({})),
        text_stream("LOOKWECHAT_TEST_OK"),
    ])
    .await;
    let config = ModelSettings {
        base_url: url,
        model: "authored-model".into(),
        ..Default::default()
    };
    let result = runtime::test_connection(&config, "authored-key").await;
    server.abort();
    assert!(result.is_ok(), "{result:?}");
    assert_eq!(requests.lock().unwrap().len(), 2);
}
#[tokio::test]
async fn cancellation_stops_waiting_for_provider() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let token = CancellationToken::new();
    let stop = token.clone();
    let ctx = RunContext { documents: None,
        path: "unused.db".into(),
        account: "authored".into(),
        gate: Arc::new(|| Box::pin(async { Ok(()) })),
        events: Arc::new(|_| {}),
        cancel: token,
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    tokio::spawn(async move {
        let (_socket, _) = listener.accept().await.unwrap();
        stop.cancel();
    });
    let config = ModelSettings {
        base_url: url,
        model: "authored-model".into(),
        ..Default::default()
    };
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        runtime::run(config, "".into(), "test".into(), vec![], ctx),
    )
    .await
    .unwrap();
    assert_eq!(result.state, "cancelled");
}

fn responses_stream(output: Value, delta: Option<&str>) -> String {
    let mut events = vec![
        json!({"type":"response.output_item.added","output_index":0,"sequence_number":1,"item":output}),
    ];
    if let Some(text) = delta {
        events.push(json!({"type":"response.output_text.delta","item_id":"msg_authored","output_index":0,"content_index":0,"sequence_number":2,"delta":text}));
    }
    events.push(json!({"type":"response.output_item.done","output_index":0,"sequence_number":3,"item":output}));
    events.push(json!({"type":"response.completed","sequence_number":4,"response":{
        "id":"resp_authored","object":"response","created_at":1,"status":"completed","model":"authored-model","output":[output],"tools":[],
        "usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15}
    }}));
    events
        .into_iter()
        .map(|e| format!("event: {}\ndata: {e}\n\n", e["type"].as_str().unwrap()))
        .collect()
}
#[tokio::test]
async fn responses_protocol_streaming_tool_roundtrip_disables_hosted_storage() {
    let tool = json!({"type":"function_call","id":"fc_authored","call_id":"call_authored","name":"connection_ping","arguments":"{}","status":"completed"});
    let message = json!({"type":"message","id":"msg_authored","role":"assistant","status":"completed","content":[{"type":"output_text","text":"LOOKWECHAT_TEST_OK","annotations":[]}]});
    let (url, requests, server) = mock_server(vec![
        responses_stream(tool, None),
        responses_stream(message, Some("LOOKWECHAT_TEST_OK")),
    ])
    .await;
    let config = ModelSettings {
        base_url: url,
        model: "authored-model".into(),
        protocol: "responses".into(),
        ..Default::default()
    };
    let result = runtime::test_connection(&config, "authored-key").await;
    server.abort();
    assert!(result.is_ok(), "{result:?}");
    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests[0].0.contains("/v1/responses"));
    assert_eq!(requests[0].1["store"], false);
    assert!(requests[1].1["input"]
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["type"] == "function_call_output" && item["call_id"] == "call_authored"));
}
#[tokio::test]
async fn account_change_before_second_request_prevents_sending_retrieved_content() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("source.db");
    setup(&path);
    let (url, requests, server) = mock_server(vec![
        tool_stream("wechat_library", json!({"action":"search"})),
        text_stream("must not happen"),
    ])
    .await;
    let gates = Arc::new(AtomicUsize::new(0));
    let ctx = RunContext { documents: None,
        path,
        account: "authored_account".into(),
        gate: Arc::new(move || {
            let gates = gates.clone();
            Box::pin(async move {
                if gates.fetch_add(1, Ordering::SeqCst) >= 2 {
                    Err("账号已变化".into())
                } else {
                    Ok(())
                }
            })
        }),
        events: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
        result: Arc::new(Mutex::new(RunResult::running())),
    };
    let config = ModelSettings {
        base_url: url,
        model: "authored-model".into(),
        ..Default::default()
    };
    let result = runtime::run(config, "authored-key".into(), "find".into(), vec![], ctx).await;
    server.abort();
    assert_eq!(result.state, "failed");
    assert_eq!(result.error.as_deref(), Some("账号已变化"));
    assert_eq!(requests.lock().unwrap().len(), 1);
}
