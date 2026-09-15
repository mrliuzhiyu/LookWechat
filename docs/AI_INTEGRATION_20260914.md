---
status: active
type: implementation
verified: 2026-09-14
---

> 2026-09-15 更新：已接入真实服务并增加未登录时的本地历史查询；下文登录要求为首次验收时的状态，最新范围见 AI_CONNECTION_20260915.md。

# AI 接入核查与实现范围

## 选型核查

已接入发布的 `rig-core = 0.42.0` 与 `rig-agent = 0.42.0`，实际使用 AgentBuilder、StreamingChat、工具注册和执行循环。直接依赖这两个包，避免根 facade 中无关向量库集成参与依赖解析。Rust 1.95 / Windows MSVC 通过编译检查。

上游为 [Rig](https://github.com/0xPlaygrounds/rig)。本轮核查了实际下载的 0.42.0 provider、agent builder、hook 与 streaming 源码：公开 hook 参数为 CompletionCallEvent；兼容旧协议需要 completions_api()。实现与测试使用发布源码，没有直接套用旧版网页例子。

| 原项目能力 | 核查与处理 |
| --- | --- |
| Rust Query | 可复用账号、会话、日期、来源、类型和游标过滤 |
| 会话列表 | 原接口最多 2000 个；新增 agent_conversations，SQL 内先过滤账号，每批 50 个分页 |
| 数据连接 | 原 UI/同步共用 Mutex；AI 使用独立 SQLITE_OPEN_READ_ONLY/query_only 连接，不执行迁移、不占同步写锁 |
| 当前账号 | probe/automatic_status 是历史诊断；新增 active_account，复用 watcher 的数据库映射身份校验 |
| 消息来源 | 复用 Record ID、context、asset_sources；打开引用前再次核对账号 |
| 界面 | AI 是独立顶层页面，不扩展数据库 View；切 Tab 保留任务，模块按需加载 |
| 附件 | 页面预览不等于模型理解；本轮 Agent 只读附件元信息与消息正文 |

## 当前功能

- AI Tab、模型设置、会话历史、流式回答、执行过程、停止、消息引用、Markdown 文件生成与原生另存为。
- 单个模型配置：API 基础地址、密钥、模型 ID、Chat Completions/Responses、最大模型调用步数和单步输出 tokens。连接测试用人工文本验证真实流式工具往返，会调用配置的 API。
- wechat_library 提供 conversations、search、read_message、context、asset_sources、write_report；账号由宿主固定，模型不能覆盖。
- 全库检索当前登录账号已导入的数据，支持按会话、字面关键词、日期、类型和聊天/收藏/朋友圈筛选。
- 查询每批最多 30 条、序列化约 36 KB；每条先读 3000 字符，长正文可用 read_message 每批 6000 字符续读。明确返回 total/has_more/next_cursor/text_truncated。
- 上下文最多前后各 25 条；附件出处底层最多 1000 条，本轮返回最多 60 条并显示截断，不能承诺完整穷举所有分享。
- 最近最多 200 个 AI 会话；每会话展示最近 100 次任务；模型续聊使用最近最多 12 个已完成问答且总文本不超过 60 KB，工具结果按需重新读取。
- 每任务默认最多 12 次模型调用（可设 2–30），10 分钟超时；输入历史序列化超过 240 KB 时停止并提示缩小范围。不同模型可能有更低上下文限制。
- 每任务最多五份报告，每份最多 100 KB，存入本机任务库，点击保存后通过原生对话框导出。

## 架构和数据边界

React → services/backend.ts → Tauri ai commands → lookwechat-agent/Rig → 用户配置的模型 API。

工具 → 当前账号校验 → lookwechat-core 独立只读连接 → lookwechat.sqlite3。

lookwechat-agent 无 Tauri 依赖，Python 不运行 AI、不上传、不写库。微信主库保持 v7。AI 设置与任务存在应用数据目录的 lookwechat-ai.sqlite3，普通 SQLite，不提供额外静态加密。用户请求先落库，完成/失败/取消后保存结果；异常退出的 running 任务下次启动标记 interrupted，不自动重放。

每次任务、模型请求和工具调用前核验当前唯一登录账号；账号变化即停止。会话历史按账号隔离。没有从其他历史目录推断当前账号。

远程 API 会收到问题、相关聊天片段和必要问答历史；设置页和输入区明确提示。网页预览不保存密钥、不调用模型、不读取真实微信。Responses 请求设置 store=false，不依赖服务端会话存储。

API Key 经 keyring 存入 Windows Credential Manager，配置只存凭据引用，前端不回读密钥。更换 endpoint 不能隐式继承密钥，须重填或明确清除。API 只接受 HTTPS，localhost/127.0.0.1/::1 可用 HTTP；不允许地址内嵌鉴权、查询参数或片段；禁用 HTTP 重定向。

模型只收到明确投影的字段，不包含 raw、数据库密钥、本机路径、附件 locator。Rig 内容遥测关闭，执行和测试 future 使用 NoSubscriber，避免 provider 异常日志带出正文；返回界面的错误经过脱敏。Markdown 不执行 HTML、不加载远程图片，只有实际检索出的 ID 能成为可点击消息来源。

## 当前未支持

语义向量检索、语音转写、图片理解、附件正文给模型读取、微信发送、系统命令、任意 SQL、任意本机文件读写、MCP 设置、定时任务、多模型配置、断点自动恢复。其他页面新增的 PDF/文档预览不属于 Agent 工具能力。

全库可检索不等于每次发出全库，也不保证一个任务预算能读完全部历史。不能恢复未导入或来源缺失的数据，不能将未完整读取的结果描述为全量总结。

## 验证

测试全部使用人工消息。已验证：超过 2000 会话分页、账号隔离、独立只读连接、raw/locator 排除、Windows 凭据读写删除、任务历史和异常恢复；本机 HTTP/SSE 模拟 API 贯通 Chat Completions 与 Responses、工具结果 ID 关联、真实 SQLite 查询、引用、取消、账号变化阻止后续发送。

前端单测覆盖流式合并、来源校验、HTML 和远程图片隔离。AI 浏览器测试使用人工桌面桥接，覆盖设置、流式任务、来源返回、跨 Tab、任务历史、文件保存和停止。

最终回归：前端 27 项单测、采集器 58 项测试、Agent 11 项 Rust 测试通过；core 测试与桌面 cargo check 通过。全套浏览器 E2E 20 项通过，包含已有聊天、资料、媒体和文档功能；生产预览下 AI 两项 E2E 也通过。

真实本地只读验收确认唯一登录账号，查询范围 152,248 条已导入记录。会话分页返回 50 个且仍有下一页，消息查询并装饰 30 条成功。首次耗时分别约 12.9 秒/16.3 秒，随后独立重跑约 0.58 秒/6.71 秒；这是当时本机状态下的测量，不是性能保证。当前仍使用字面检索和精确计数，广范围查询可能等待数秒，尚未实现 FTS/向量检索加速。验收没有调用模型，也没有输出账号、正文或本机路径。

复查入口：先 cargo build -p lookwechat-core --example agent_read_probe，再用项目 .venv/Scripts/python.exe scripts/verify_ai_local.py；需要当前微信唯一账号登录和桌面已初始化的本地库。脚本仅输出白名单聚合指标，不执行采集或写库。

检查命令：npm run type-check、npm test、npm run test:collector、cargo test -p lookwechat-core -p lookwechat-agent、cargo check -p lookwechat-desktop。

与其他开发任务同时构建时，为避免竞争 dist 和端口 1421，使用 npm run build -- --outDir artifacts/ai-build，随后 npx playwright test --config playwright.ai.config.ts。测试截图在 artifacts/ui/ai-*.png，只含人工内容。

本次没有使用用户真实模型凭据做远程推理验收；用户配置后需通过“保存并测试连接”验证实际服务。

使用方式：重新运行 npm run desktop:dev，打开设置，填写 API 基础地址、模型 ID 和密钥，选择服务支持的协议，再“保存并测试连接”。连接验证通过后，在 AI 页输入任务。网页预览不能代替真实桌面调用。本轮完成源码接入与编译检查，没有制作新安装包。
