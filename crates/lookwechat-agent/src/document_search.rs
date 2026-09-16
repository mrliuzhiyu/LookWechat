//! Cross-attachment literal search, with bounded reads and explicit incomplete coverage.
use crate::{
    runtime::{Citation, ResultBlock, RunContext},
    scope::QueryScope,
    tools::{read_document, safe_record, Arguments},
};
use lookwechat_core::{Query, Store};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub(crate) async fn search(
    context: &RunContext,
    mut args: Arguments,
) -> Result<(Value, Vec<Citation>), String> {
    if context.documents.is_none() {
        return Err("当前宿主尚未提供附件正文读取".into());
    }
    if args.text.trim().is_empty()
        || args.page > 2000
        || args.offset > 2_000_000
        || args.document_hash.len() > 64
        || !args.snapshot_id.is_empty()
        || !["", "file"].contains(&args.kind.as_str())
        || !["", "chat", "favorite", "moments"].contains(&args.origin.as_str())
    {
        return Err("请提供正文关键词及有效的文档搜索范围".into());
    }
    if args.record_id.is_empty()
        && (args.page > 1 || args.offset > 0 || !args.document_hash.is_empty())
    {
        return Err("续读文档需要完整的来源、页码和原件指纹".into());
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
    let scope = QueryScope {
        conversation_id: args.conversation_id.clone(),
        date_from: args.date_from.clone(),
        date_until: args.date_until.clone(),
    };
    let search_key = format!(
        "{:x}",
        Sha256::digest(
            serde_json::to_vec(&(
                &context.account,
                &scope,
                &args.text,
                &args.origin,
                args.saved_only
            ))
            .map_err(|_| "搜索范围无效")?
        )
    );
    let path = context.path.clone();
    let account = context.account.clone();
    let query_args = args.clone();
    let (row, total, more_files) = tokio::task::spawn_blocking(move || {
        if account.is_empty() {
            return Err("微信账号未确认".to_string());
        }
        let store = Store::open_read_only(path).map_err(|_| "资料库不可用")?;
        let page = store
            .query(&Query {
                source: "wechat".into(),
                account_id: account.clone(),
                kind: "file".into(),
                conversation_id: query_args.conversation_id.clone(),
                date_from: query_args.date_from.clone(),
                date_until: query_args.date_until.clone(),
                origin: query_args.origin.clone(),
                saved_only: query_args.saved_only,
                before_at: query_args.before_at.clone(),
                before_id: query_args.before_id.clone(),
                limit: 2,
                ..Default::default()
            })
            .map_err(|_| "文件范围或续读游标无效")?;
        let total = page.total;
        let (mut row, more) = if query_args.record_id.is_empty() {
            let more = page.records.len() > 1;
            (page.records.into_iter().next(), more)
        } else {
            let row = store
                .get_record(&query_args.record_id)
                .map_err(|_| "原文件记录已不可用，请重新搜索")?;
            if row.source != "wechat"
                || row.account_id != account
                || row.record.kind != "file"
                || !scope.contains(&row)
                || (!query_args.origin.is_empty()
                    && row.record.details["origin"].as_str().unwrap_or("chat") != query_args.origin)
                || (query_args.saved_only
                    && !row.saved
                    && row.record.details["source_saved"] != true)
                || query_args.before_id != row.id
                || query_args.before_at != row.record.occurred_at
                || query_args.document_hash.is_empty()
            {
                return Err("文档续读不在本次搜索范围内或缺少原件指纹".into());
            }
            (Some(row), !page.records.is_empty())
        };
        if let Some(row) = row.as_mut() {
            store.decorate(row).map_err(|_| "文件信息读取失败")?;
        }
        Ok((row, total, more))
    })
    .await
    .map_err(|_| "文件查询任务中断")??;
    let mut output = json!({"search_key":search_key,"query":args.text,"total_candidates":total,"has_more":false,
        "documents":[],"scope":"当前账号已导入文件记录；逐个搜索 PDF/TXT/Markdown 正文，区分大小写；未建立全库附件正文索引",
        "note":"每批最多一个文件、四页和6000字符；仅已扫描部分可判定匹配。原件缺失、不支持格式、空白扫描页与失败都不是没有内容。候选文件按当前资料库计数，可能包含同一文件的多次分享；跨轮重新统计，资料库可能继续更新，不能据此声称全库无结果。"});
    let Some(row) = row else {
        return Ok((output, vec![]));
    };
    let (record, citation) = safe_record(&row);
    let mut read_args = args.clone();
    read_args.action = "read_document".into();
    read_args.record_id = row.id.clone();
    let part = read_document(context, &read_args).await;
    // A login change/cancellation is never treated as an ordinary unreadable file.
    (context.gate)().await?;
    if context.cancel.is_cancelled() {
        return Err("任务已停止".into());
    }
    let mut document = json!({"record":record,"start_page":args.page.max(1),"start_offset":args.offset,
        "status":"unavailable","pages":[],"scanned_pages":[],"empty_pages":[],"has_more":false,
        "note":"本次未能读取正文：可能是原件不可用、格式不支持、解析失败或超时；不能据此判断未匹配。可打开原文件核对或重试。"});
    let mut resume = None;
    if let Ok((part, _)) = part {
        let matches = part["pages"].as_array().map_or(0, Vec::len);
        document = part.clone();
        document["record"] = record;
        document["start_page"] = json!(args.page.max(1));
        document["start_offset"] = json!(args.offset);
        document["status"] = json!(if matches > 0 {
            "matched"
        } else {
            "no_match_in_scanned_part"
        });
        if part["has_more"] == true {
            let page = part["next_page"]
                .as_u64()
                .filter(|p| (1..=2000).contains(p))
                .ok_or("文档返回的续读页码无效")?;
            let offset = part["next_offset"]
                .as_u64()
                .filter(|p| *p <= 2_000_000)
                .ok_or("文档返回的续读位置无效")?;
            let hash = part["sha256"]
                .as_str()
                .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
                .ok_or("文档返回的原件指纹无效")?;
            if page < u64::from(args.page.max(1))
                || (page == u64::from(args.page.max(1)) && offset <= u64::from(args.offset))
            {
                return Err("文档续读没有前进，请重新读取文件".into());
            }
            resume = Some((page as u32, offset as u32, hash.to_string()));
        }
    }
    args.before_at = row.record.occurred_at;
    args.before_id = row.id;
    args.title.clear();
    args.content.clear();
    if let Some((page, offset, hash)) = resume {
        args.record_id = args.before_id.clone();
        args.page = page;
        args.offset = offset;
        args.document_hash = hash;
        output["has_more"] = json!(true);
        output["next_query"] = json!(args);
    } else if more_files {
        args.record_id.clear();
        args.page = 1;
        args.offset = 0;
        args.document_hash.clear();
        output["has_more"] = json!(true);
        output["next_query"] = json!(args);
    }
    output["documents"] = json!([document]);
    Ok((output, vec![citation]))
}

/// Count only published records. A successful tail page is not proof earlier pages were read.
pub(crate) fn measure(output: &mut Value, blocks: &[ResultBlock]) {
    let mut states: BTreeMap<String, (bool, bool, bool)> = BTreeMap::new();
    let prior = blocks
        .iter()
        .filter(|b| b.action == "search_documents" && b.data["search_key"] == output["search_key"])
        .flat_map(|b| b.data["documents"].as_array().into_iter().flatten());
    for doc in prior.chain(output["documents"].as_array().into_iter().flatten()) {
        let Some(id) = doc["record"]["id"].as_str() else {
            continue;
        };
        let state = states.entry(id.into()).or_default();
        state.0 |= doc["status"] == "matched";
        state.1 |= doc["status"] == "unavailable";
        state.2 |= !doc["empty_pages"].as_array().is_none_or(Vec::is_empty);
    }
    output["search_coverage"] = json!({"attempted_records":states.len(),"matched_records":states.values().filter(|s|s.0).count(),
        "unavailable_records":states.values().filter(|s|s.1).count(),"records_with_empty_pages":states.values().filter(|s|s.2).count(),
        "basis":"本轮触达的文件记录，包含部分读取；不是完整读取数量或全库覆盖证明"});
}
