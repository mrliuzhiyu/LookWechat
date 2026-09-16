//! Bounded day snapshots and measured coverage. No raw payloads or local paths are retained.
use crate::{
    runtime::{Citation, ResultBlock, RunContext},
    scope::QueryScope,
    tools::{safe_record, Arguments},
};
use chrono::{DateTime, Local, TimeZone, Utc};
use lookwechat_core::{Error, Query, Store};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

const MAX_RECORDS: usize = 2000;
const MAX_BYTES: usize = 6_000_000;

#[derive(Clone)]
pub struct DailySnapshot {
    scope: QueryScope,
    account: String,
    id: String,
    at: String,
    total: u64,
    unknown_time: Option<u64>,
    records: Vec<(Value, Citation)>,
}

/// Resolve both boundaries independently so a daylight-saving day may be 23 or 25 hours.
pub fn today_bounds() -> Result<(String, String), String> {
    let day = Local::now().date_naive();
    let next = day.succ_opt().ok_or("无法确定明天的日期")?;
    let start = Local
        .from_local_datetime(&day.and_hms_opt(0, 0, 0).unwrap())
        .earliest()
        .ok_or("本地日界不存在，请明确指定带时区的日期范围")?;
    let end = Local
        .from_local_datetime(&next.and_hms_opt(0, 0, 0).unwrap())
        .earliest()
        .ok_or("本地日界不存在，请明确指定带时区的日期范围")?;
    Ok((start.to_rfc3339(), end.to_rfc3339()))
}

pub(crate) fn read_day(
    context: &RunContext,
    mut args: Arguments,
) -> Result<(Value, Vec<Citation>), String> {
    if context.account.is_empty() {
        return Err("微信账号未确认".into());
    }
    if !args.text.is_empty()
        || !args.kind.is_empty()
        || args.saved_only
        || !args.origin.is_empty()
        || !args.before_at.is_empty()
        || !args.before_id.is_empty()
    {
        return Err("每日回顾不按关键词或消息类型抽样；需要定向检索请使用 search".into());
    }
    if args.snapshot_id.len() > 64 || (args.offset > 0 && args.snapshot_id.is_empty()) {
        return Err("请使用每日回顾返回的完整续读参数".into());
    }
    if args.date_from.is_empty() && args.date_until.is_empty() {
        (args.date_from, args.date_until) = today_bounds()?;
    }
    let host_scope = context
        .result
        .lock()
        .map_err(|_| "任务状态不可用")?
        .scope
        .clone();
    host_scope.intersect(
        &mut args.conversation_id,
        &mut args.date_from,
        &mut args.date_until,
    )?;
    let start = DateTime::parse_from_rfc3339(&args.date_from).map_err(|_| "请指定回顾起点")?;
    let end = DateTime::parse_from_rfc3339(&args.date_until).map_err(|_| "请指定回顾终点")?;
    if (end - start).num_seconds() <= 0 || (end - start).num_seconds() > 26 * 3600 {
        return Err("每日回顾一次最多覆盖 26 小时，请按天查询".into());
    }
    let scope = QueryScope {
        conversation_id: args.conversation_id,
        date_from: args.date_from,
        date_until: args.date_until,
    };
    let cached = context
        .result
        .lock()
        .map_err(|_| "任务状态不可用")?
        .daily
        .as_ref()
        .filter(|s| s.scope == scope && s.account == context.account)
        .cloned();
    let snapshot = if let Some(snapshot) = cached {
        snapshot
    } else {
        let store = Store::open_read_only(&context.path).map_err(|_| "无法读取本地资料库")?;
        let snapshot = store
            .agent_read_snapshot(|store| {
                let mut query = Query {
                    source: "wechat".into(),
                    account_id: context.account.clone(),
                    conversation_id: scope.conversation_id.clone(),
                    date_from: scope.date_from.clone(),
                    date_until: scope.date_until.clone(),
                    origin: "chat".into(),
                    limit: 30,
                    ..Default::default()
                };
                let mut records = Vec::new();
                let mut bytes = 0;
                let mut total = 0;
                'pages: loop {
                    if context.cancel.is_cancelled() {
                        return Err(Error::Invalid("任务已停止".into()));
                    }
                    let page = store.query(&query)?;
                    if query.offset == 0 {
                        total = page.total;
                    }
                    if page.records.is_empty() {
                        break;
                    }
                    for mut row in page.records {
                        store.decorate(&mut row)?;
                        let record = safe_record(&row);
                        let size = record.0.to_string().len();
                        if records.len() == MAX_RECORDS || bytes + size > MAX_BYTES {
                            break 'pages;
                        }
                        bytes += size;
                        records.push(record);
                    }
                    query.offset += 30;
                    if u64::from(query.offset) >= total {
                        break;
                    }
                }
                // Unknown dates cannot be assigned to this day. Do not count outside a host date boundary.
                let unknown_time =
                    if host_scope.date_from.is_empty() && host_scope.date_until.is_empty() {
                        Some(
                            store
                                .query(&Query {
                                    date_from: String::new(),
                                    date_until: String::new(),
                                    unknown_time: true,
                                    offset: 0,
                                    limit: 1,
                                    ..query
                                })?
                                .total,
                        )
                    } else {
                        None
                    };
                let fingerprint =
                    serde_json::to_vec(&(&scope, &context.account, total, unknown_time, &records))?;
                let id = format!("{:x}", Sha256::digest(fingerprint));
                Ok(DailySnapshot {
                    scope: scope.clone(),
                    account: context.account.clone(),
                    id,
                    at: Utc::now().to_rfc3339(),
                    total,
                    unknown_time,
                    records,
                })
            })
            .map_err(|_| "读取当天快照失败或已取消，请重试")?;
        let snapshot = std::sync::Arc::new(snapshot);
        context.result.lock().map_err(|_| "任务状态不可用")?.daily = Some(snapshot.clone());
        snapshot
    };
    if !args.snapshot_id.is_empty() && args.snapshot_id != snapshot.id {
        return Err("当天资料已变化，旧续读位置已失效。请将 offset 设为 0、清空 snapshot_id，重新回顾；不要合并两次覆盖统计".into());
    }
    let offset = args.offset as usize;
    if offset > snapshot.records.len() {
        return Err("续读位置超出当天快照".into());
    }
    let mut rows = Vec::new();
    let mut citations = Vec::new();
    let mut bytes = 0;
    for (row, citation) in snapshot.records.iter().skip(offset).take(30) {
        let size = row.to_string().len();
        if !rows.is_empty() && bytes + size > 36_000 {
            break;
        }
        bytes += size;
        rows.push(row.clone());
        citations.push(citation.clone());
    }
    let next = offset + rows.len();
    let more = next < snapshot.records.len();
    Ok((
        json!({"records":rows,"total":snapshot.total,"returned":citations.len(),"snapshot_id":snapshot.id,
        "date_from":snapshot.scope.date_from,"date_until":snapshot.scope.date_until,
        "has_more":more,"end_offset":next,"next_offset":if more {Some(next)} else {None},"truncated":snapshot.total > snapshot.records.len() as u64,
        "coverage":{"total_records":snapshot.total,
            "captured_records":snapshot.records.len(),"snapshot_capped":snapshot.total > snapshot.records.len() as u64,
            "unknown_time_records":snapshot.unknown_time,"snapshot_at":snapshot.at},
        "scope":"当前账号已导入聊天；本轮实际返回的去重记录数，非全天工作证明",
        "note":"sender_role 仅说明谁发送消息，不证明转发或引用内容属于本人。read_records 是本轮已交给模型的正文片段数，不表示已理解所有正文或附件；重复读取不增加计数，跨轮重新计数。unknown_time_records 是该账号/会话所有日期下无法归日的记录，不能算作当天。快照最多2000条/6MB，达到上限请缩小会话或时段。"}),
        citations,
    ))
}

/// Called under the publication lock AFTER cancellation/account checks. Parallel/repeated calls
/// count only records actually published; failed/discarded reads never inflate coverage.
pub(crate) fn measure_coverage(output: &mut Value, blocks: &[ResultBlock]) {
    let mut ids = BTreeSet::new();
    let mut conversations = BTreeSet::new();
    let mut own = 0;
    let mut other = 0;
    let mut unknown = 0;
    let mut excerpts = 0;
    let mut media = 0;
    let previous = blocks
        .iter()
        .filter(|b| b.action == "review_day" && b.data["snapshot_id"] == output["snapshot_id"])
        .flat_map(|b| b.data["records"].as_array().into_iter().flatten());
    for row in previous.chain(output["records"].as_array().into_iter().flatten()) {
        let Some(id) = row["id"].as_str() else {
            continue;
        };
        if !ids.insert(id.to_string()) {
            continue;
        }
        conversations.insert(row["conversation_id"].as_str().unwrap_or("").to_string());
        match row["sender_role"].as_str() {
            Some("self") => own += 1,
            Some("other") => other += 1,
            _ => unknown += 1,
        }
        if row["text_truncated"] == true || row["quote"]["text_truncated"] == true {
            excerpts += 1;
        }
        if matches!(
            row["kind"].as_str(),
            Some("image" | "audio" | "video" | "file" | "other")
        ) {
            media += 1;
        }
    }
    let coverage = &mut output["coverage"];
    coverage["read_records"] = json!(ids.len());
    coverage["unread_records"] = json!(coverage["total_records"]
        .as_u64()
        .unwrap_or(0)
        .saturating_sub(ids.len() as u64));
    coverage["self_records"] = json!(own);
    coverage["other_records"] = json!(other);
    coverage["unknown_sender_records"] = json!(unknown);
    coverage["conversations_read"] = json!(conversations.len());
    coverage["excerpt_records"] = json!(excerpts);
    coverage["uninterpreted_media_records"] = json!(media);
}
