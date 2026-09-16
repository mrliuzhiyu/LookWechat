use crate::runtime::{AgentEvent, Artifact, Citation, ResultBlock, RunContext};
use lookwechat_core::{Query, Record, Store};
use rig_agent::tool::{Tool, ToolContext};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone)]
pub struct WechatTool(pub RunContext);
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Arguments {
    pub action: String,
    pub text: String,
    pub conversation_id: String,
    pub date_from: String,
    pub date_until: String,
    pub kind: String,
    pub origin: String,
    pub saved_only: bool,
    pub before_at: String,
    pub before_id: String,
    pub offset: u32,
    pub record_id: String,
    pub page: u32,
    pub document_hash: String,
    pub snapshot_id: String,
    pub title: String,
    pub content: String,
}
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct ToolError(pub String);
impl From<String> for ToolError {
    fn from(s: String) -> Self {
        Self(s)
    }
}
impl Tool for WechatTool {
    const NAME: &'static str = "wechat_library";
    type Args = Arguments;
    type Output = String;
    type Error = ToolError;
    fn description(&self) -> String {
        "查询当前账号的本地微信资料；生成 Markdown 文件。没有任意 SQL、发送微信或命令执行权限。"
            .into()
    }
    fn parameters(&self) -> Value {
        json!({"type":"object","properties":{
        "action":{"type":"string","enum":["capabilities","conversations","search","search_documents","review_day","read_message","read_document","context","asset_sources","write_report"]},
        "snapshot_id":{"type":"string","description":"review_day 续读时原样传回 next_query 的快照标识，勿自行构造偏移"},
        "page":{"type":"integer","minimum":1,"description":"read_document 起始页，从 1 开始；每次最多扫描 4 页，按返回游标继续"},
        "document_hash":{"type":"string","description":"文档续读时原样传回上一批 sha256，防止原件变化导致漏读"},
        "text":{"type":"string","description":"会话名称或正文关键词；read_document/search_documents 时为文件内精确关键词（区分大小写）。search_documents 必填，不按文件名筛选，可直接跨文件逐批搜索正文"},
        "conversation_id":{"type":"string","description":"由 conversations 返回；留空搜索当前账号全库"},
        "date_from":{"type":"string","description":"含时区 RFC3339 起点（含）"},"date_until":{"type":"string","description":"含时区 RFC3339 终点（不含）"},
        "kind":{"type":"string","enum":["","text","link","image","file","video","audio","other"]},
        "origin":{"type":"string","enum":["","chat","favorite","moments"]},
        "saved_only":{"type":"boolean","description":"只看微信收藏或本地标记；默认 false，可结合 origin 限定来源"},
        "before_at":{"type":"string"},"before_id":{"type":"string","description":"search 返回的下一页游标，须同时传 before_at"},
        "offset":{"type":"integer","minimum":0,"description":"conversations 的会话偏移；read_message 的正文字符偏移；review_day 返回的续读偏移"},
        "record_id":{"type":"string","description":"context/asset_sources 使用精确消息 ID"},
        "title":{"type":"string","description":"生成报告的文件标题"},"content":{"type":"string","description":"write_report 的完整 Markdown 正文"}
    },"required":["action"],"additionalProperties":false})
    }
    async fn call(&self, _: &mut ToolContext, args: Arguments) -> Result<String, ToolError> {
        self.execute(args).await.map_err(Into::into)
    }
}
impl WechatTool {
    pub async fn execute(&self, args: Arguments) -> Result<String, String> {
        if self.0.cancel.is_cancelled() {
            return Err("任务已停止".into());
        }
        (self.0.gate)().await?;
        if args.action == "capabilities" {
            return Ok(json!({"available":["列出和查找会话","按关键词、日期、会话、类型检索消息与附件元信息","查看微信收藏与朋友圈已导入记录","读取长消息、前后上下文与附件分享出处","整理待办、按当天聊天快照分批回顾，核对发送者和已读/未读范围并附来源","读取 PDF/TXT/Markdown 正文；不知道文件名时也能跨附件逐批检索正文关键词","生成并在对话中阅读 Markdown 报告"],"viewer":["原文和上下文在当前对话展开","本机已恢复图片、语音、视频和 PDF/TXT/Markdown 可在对话内查看；Office 依赖系统程序"],"unavailable":["电脑活动记录与 TEXTVIEW 数据未接入","语义向量检索","图片理解、语音转写、Office 正文与扫描件 OCR","发送微信或执行系统命令"],"scope":"宿主选定账号的本机已导入资料；内容可能不是最新"}).to_string());
        }
        if self
            .0
            .result
            .lock()
            .map_err(|_| "任务状态不可用")?
            .steps
            .len()
            > 80
        {
            return Err("本次工具调用达到上限，请缩小任务范围".into());
        }
        if args.action == "write_report" {
            if args.title.trim().is_empty()
                || args.title.chars().count() > 100
                || args.content.trim().is_empty()
                || args.content.len() > 100_000
            {
                return Err("报告标题或正文为空或超过上限".into());
            }
            let artifact = Artifact {
                id: uuid::Uuid::new_v4().to_string(),
                title: args.title,
                content: args.content,
            };
            {
                let mut r = self.0.result.lock().map_err(|_| "任务状态不可用")?;
                if r.artifacts.len() >= 5 {
                    return Err("每次任务最多生成五份文件".into());
                }
                r.artifacts.push(artifact.clone());
            }
            self.0.step("已生成 Markdown 文件".into());
            (self.0.events)(AgentEvent::Document {
                artifact: artifact.clone(),
            });
            return Ok(json!({"artifact_id":artifact.id,"title":artifact.title,"status":"已生成，可从任务中保存到本机"}).to_string());
        }
        if args.text.chars().count() > 200
            || args.conversation_id.len() > 256
            || args.record_id.len() > 256
        {
            return Err("查询参数过长".into());
        }
        let label = match args.action.as_str() {
            "conversations" => "正在查找会话",
            "search" => "正在检索本地记录",
            "search_documents" => "正在搜索附件正文",
            "review_day" => "正在核对当天记录与读取范围",
            "read_message" => "正在读取消息正文",
            "read_document" => "正在读取文档正文",
            "context" => "正在读取聊天上下文",
            "asset_sources" => "正在查找附件出处",
            _ => return Err("不支持的工具操作".into()),
        };
        self.0.step(label.into());
        let context = self.0.clone();
        let action = args.action.clone();
        let mut next_args = args.clone();
        next_args.title.clear();
        next_args.content.clear();
        let (mut output, citations) = if action == "read_document" {
            read_document(&context, &args).await?
        } else if action == "search_documents" {
            crate::document_search::search(&context, args).await?
        } else { tokio::task::spawn_blocking(move || read(&context, args)).await.map_err(|_| "资料查询任务异常结束")?? };
        if self.0.cancel.is_cancelled() {
            return Err("任务已停止".into());
        }
        (self.0.gate)().await?;
        if self.0.cancel.is_cancelled() { return Err("任务已停止".into()); }
        if output["has_more"] == true {
            let can_continue = if action == "search" {
                if let (Some(at), Some(id)) = (output["next_cursor"]["before_at"].as_str(), output["next_cursor"]["before_id"].as_str()) {
                    next_args.before_at = at.into(); next_args.before_id = id.into(); true
                } else { false }
            } else if action == "read_document" {
                if let (Some(page),Some(offset),Some(hash))=(output["next_page"].as_u64(),output["next_offset"].as_u64(),output["sha256"].as_str()) {
                    next_args.page=page as u32;next_args.offset=offset as u32;next_args.document_hash=hash.into();true
                } else { false }
            } else if action == "review_day" {
                if let Some(offset) = output["next_offset"].as_u64() {
                    next_args.offset = offset as u32;
                    next_args.snapshot_id = output["snapshot_id"].as_str().unwrap_or("").into();
                    next_args.date_from = output["date_from"].as_str().unwrap_or("").into();
                    next_args.date_until = output["date_until"].as_str().unwrap_or("").into();
                    true
                } else { false }
            } else if action == "conversations" || action == "read_message" {
                if let Some(offset) = output["next_offset"].as_u64() { next_args.offset = offset as u32; true } else { false }
            } else { false };
            if can_continue { output["next_query"] = serde_json::to_value(next_args).map_err(|_| "查询游标不可用")?; }
        }
        let mut block = ResultBlock {
            id: uuid::Uuid::new_v4().to_string(),
            title: match action.as_str() {
                "conversations" => "找到的会话",
                "search" => "检索结果",
                "search_documents" => "附件正文搜索",
                "review_day" => "当天记录与覆盖范围",
                "read_message" => "消息正文",
                "read_document" => "文档正文",
                "context" => "相关上下文",
                _ => "分享出处",
            }.into(),
            action,
            data: output.clone(),
        };
        {
            let mut result = self.0.result.lock().map_err(|_| "任务状态不可用")?;
            if block.action == "review_day" {
                crate::daily::measure_coverage(&mut output, &result.blocks);
                block.data = output.clone();
            }
            if block.action == "search_documents" {
                crate::document_search::measure(&mut output, &result.blocks);
                block.data = output.clone();
            }
            result.blocks.push(block.clone());
            for citation in &citations {
                if !result.citations.iter().any(|c| c.id == citation.id)
                    && result.citations.len() < 3000
                {
                    result.citations.push(citation.clone());
                }
            }
        }
        (self.0.events)(AgentEvent::Sources { citations });
        (self.0.events)(AgentEvent::Result { block });
        Ok(output.to_string())
    }
}
pub(crate) async fn read_document(context: &RunContext, args: &Arguments) -> Result<(Value, Vec<Citation>), String> {
    if args.page > 2000 || args.offset > 2_000_000 || args.document_hash.len() > 64 { return Err("文档读取位置无效".into()); }
    let reader=context.documents.as_ref().ok_or("当前宿主尚未提供附件正文读取")?;
    let path=context.path.clone();let id=args.record_id.clone();let account=context.account.clone();
    let scope=context.result.lock().map_err(|_| "任务状态不可用")?.scope.clone();
    let row=tokio::task::spawn_blocking(move || {
        let store=Store::open_read_only(path).map_err(|_| "资料库不可用")?;
        let mut row=store.get_record(&id).map_err(|_| "文档来源不存在")?;
        if row.source!="wechat" || row.account_id!=account || !scope.contains(&row) { return Err("文档不在本次账号与查询范围内".to_string()); }
        if row.record.kind!="file" { return Err("所选记录不是文件，请先查找文件记录".into()); }
        store.decorate(&mut row).map_err(|_| "无法读取文档来源")?;Ok(row)
    }).await.map_err(|_| "文档来源读取失败")??;
    let (_,citation)=safe_record(&row);let record_id=row.id.clone();
    let mut output=tokio::select! {
        _=context.cancel.cancelled()=>return Err("任务已停止".into()),
        result=tokio::time::timeout(std::time::Duration::from_secs(45), reader(row,args.page.max(1),args.offset,args.text.clone(),args.document_hash.clone()))=>result.map_err(|_| "文档读取超过 45 秒，请缩小范围或使用阅读器")??
    };
    output["record_id"]=json!(record_id);
    Ok((output,vec![citation]))
}
fn read(context: &RunContext, mut args: Arguments) -> Result<(Value, Vec<Citation>), String> {
    if args.action == "review_day" { return crate::daily::read_day(context, args); }
    let scope = context.result.lock().map_err(|_| "任务状态不可用")?.scope.clone();
    if args.action == "search" { scope.intersect(&mut args.conversation_id, &mut args.date_from, &mut args.date_until)?; }
    let store = Store::open_read_only(&context.path).map_err(|_| "无法读取本地资料库")?;
    if context.account.is_empty() {
        return Err("微信账号未确认".into());
    }
    if args.action == "conversations" {
        if scope.active() { return Ok((json!({"conversations":[],"has_more":false,"note":"用户已限定检索范围；请调用 search 读取范围内消息，不能枚举全库会话"}), vec![])); }
        return store
            .agent_conversations(&context.account, &args.text, args.offset)
            .map(|v| (v, vec![]))
            .map_err(|_| "会话查询失败".into());
    }
    if args.action == "read_message" {
        let mut row = store
            .get_record(&args.record_id)
            .map_err(|_| "消息不存在")?;
        if row.account_id != context.account || row.source != "wechat" {
            return Err("消息不属于当前微信账号".into());
        }
        if !scope.contains(&row) { return Err("消息不在用户所选范围内".into()); }
        store.decorate(&mut row).map_err(|_| "读取消息失败")?;
        let (mut value, citation) = safe_record(&row);
        let count = row.record.text.chars().count();
        let offset = args.offset as usize;
        if offset > count {
            return Err("正文偏移超过消息长度".into());
        }
        let text: String = row.record.text.chars().skip(offset).take(6000).collect();
        let end = offset + text.chars().count();
        value["text"] = json!(text);
        value["text_truncated"] = json!(end < count || offset > 0);
        return Ok((
            json!({"record":value,"total_characters":count,"offset":offset,"next_offset":if end<count{Some(end)}else{None},"has_more":end<count,"scope":"已导入的展示正文，未包含 raw 原始协议或附件正文"}),
            vec![citation],
        ));
    }
    let mut page = if args.action == "search" {
        if ![
            "", "text", "link", "image", "file", "video", "audio", "other",
        ]
        .contains(&args.kind.as_str())
            || !["", "chat", "favorite", "moments"].contains(&args.origin.as_str())
        {
            return Err("查询类型无效".into());
        }
        store.query(&Query {
            source: "wechat".into(),
            account_id: context.account.clone(),
            text: args.text,
            conversation_id: args.conversation_id,
            date_from: args.date_from,
            date_until: args.date_until,
            kind: args.kind,
            origin: args.origin,
            saved_only: args.saved_only,
            limit: 30,
            before_at: args.before_at,
            before_id: args.before_id,
            ..Default::default()
        })
    } else {
        let anchor = store
            .get_record(&args.record_id)
            .map_err(|_| "消息不存在")?;
        if anchor.account_id != context.account || anchor.source != "wechat" {
            return Err("消息不属于当前微信账号".into());
        }
        if !scope.contains(&anchor) { return Err("消息不在用户所选范围内".into()); }
        if args.action == "context" {
            store.context(&args.record_id)
        } else {
            store.asset_sources(&args.record_id)
        }
    }
    .map_err(|_| "查询失败，请检查日期格式或消息是否支持此操作")?;
    if scope.active() && args.action != "search" {
        page.records.retain(|row| scope.contains(row));
        page.total = page.records.len() as u64;
    }
    let mut rows = Vec::new();
    let mut citations = Vec::new();
    let mut bytes = 0;
    let mut last = None;
    for mut row in page.records.iter().take(60).cloned() {
        if row.account_id != context.account || row.source != "wechat" {
            return Err("查询账号范围不匹配".into());
        }
        store
            .decorate(&mut row)
            .map_err(|_| "读取消息展示内容失败")?;
        let (value, citation) = safe_record(&row);
        let size = value.to_string().len();
        if bytes + size > 36_000 {
            break;
        }
        bytes += size;
        last = Some(json!({"before_at":row.record.occurred_at,"before_id":row.id}));
        rows.push(value);
        citations.push(citation);
    }
    let truncated = rows.len() < page.records.len();
    let more = truncated || (args.action == "search" && page.records.len() == 30);
    // Context is an anchor window, not cursor-ordered; only search has a next cursor.
    let next = if args.action == "search" && more {
        last
    } else {
        None
    };
    Ok((
        json!({"records":rows,"total":page.total,"returned":citations.len(),"has_more":more,"next_cursor":next,
        "scope":if args.action=="context"{"锚点前后各最多25条"}else if args.action=="asset_sources"{"最多1000条分享出处，本批最多60条；更多可用search按会话读取"}else{"当前账号已导入记录"},
        "truncated":truncated,"note":"正文每条最多3000字符；附件仅有元信息，未读取图片语音或文档正文"}),
        citations,
    ))
}
fn clipped(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
pub(crate) fn safe_record(row: &Record) -> (Value, Citation) {
    let r = &row.record;
    let d = &r.details;
    let sender = d["sender"].as_str().unwrap_or("");
    let text = clipped(&r.text, 3000);
    let attachments: Vec<Value> = d["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .take(12)
        .map(|a| json!({"name":clipped(a["name"].as_str().unwrap_or(""),200),"size":a["size"]}))
        .collect();
    let known = d["timestamp_known"] != false;
    let message_type = d["rich"]["type"].as_str().filter(|kind|
        ["quote", "forward", "location", "contact", "transfer", "redpacket", "miniapp", "channel", "file", "system"].contains(kind));
    let quote = if message_type == Some("quote") {
        let quoted = d["rich"]["text"].as_str().unwrap_or("");
        Some(json!({"sender":clipped(d["rich"]["sender"].as_str().unwrap_or(""),100),
            "text":clipped(quoted,1000),"text_truncated":quoted.chars().count()>1000,
            "attribution":"引用内容，不属于当前发送者的陈述；原发生时间未核实"}))
    } else { None };
    let citation = Citation {
        id: row.id.clone(),
        conversation_name: clipped(&r.conversation_name, 200),
        sender: clipped(sender, 100),
        occurred_at: if known {
            r.occurred_at.clone()
        } else {
            String::new()
        },
        text: clipped(&r.text, 240),
    };
    (
        json!({"id":row.id,"conversation_id":r.conversation_id,"conversation_name":citation.conversation_name,"sender":citation.sender,"sender_role":row.sender_role(),
        "occurred_at":citation.occurred_at,"timestamp_known":known,"kind":r.kind,"title":clipped(&r.title,300),"text":text,
        "text_truncated":r.text.chars().count()>3000,"origin":d["origin"].as_str().unwrap_or("chat"),"attachments":attachments,
        "message_type":message_type,"quote":quote,
        "url":r.url.as_ref().map(|s|clipped(s,2000))}),
        citation,
    )
}
