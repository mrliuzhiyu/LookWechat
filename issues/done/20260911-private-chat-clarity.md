# 个人聊天可发现性与聊天阅读

状态：✅ 已验收

原因：已读取 88 个个人会话、约 3359 条消息，但默认资料视图/全部会话使个人聊天埋在 689 个公众号后，分类选择器不够明显。空分类还会查询全库消息，容易造成串会话错觉。

- [x] 默认打开聊天的个人分类，个人/群聊/公众号/全部为可见入口并显示数量。检查：`npm test`、`npx playwright test`。
- [x] 会话行像聊天列表：头像、名称、最近消息、简短时间；正文左右区分发送者。检查：`npx playwright test`、示例宽窄屏截图。
- [x] 切换会话不闪现上一个会话；空分类无全库消息；搜索状态清楚。检查：`npm test` 的 library 测试，revision/requestVersion 过期响应隔离。
- [x] 原生核对个人真实消息、头像与方向；示例宽窄屏和既有功能测试通过。检查：原生应用启用仅本机临时 CDP 后运行 `node scripts/verify_private_chat.mjs`，验收后关闭调试端口。
- [x] 同步当前架构说明，保持只读灰白，不模拟消息发送。检查：README 和 docs/ARCHITECTURE.md。

## 验收证据

- 真实桌面默认显示 88 个个人会话。抽样会话 57 条消息，35 条对方、22 条自己，37 个头像图片已加载；切至公众号再返回个人成功，前端 console/page error 为 0。自动读取期间公众号增至 691 个，因此诊断时的 689 个是当时快照。
- `artifacts/ui/native-private-verification.json` 仅记录聚合数量；原生截图 `artifacts/ui/native-private-redacted.png` 已遮罩姓名、正文、头像和图片。
- `npm run build`、7 个前端单元测试、3 个 Playwright 流程、35 个 Python 测试、10 个 Rust core 测试及桌面构建通过。
- `artifacts/ui/personal-chat.png` 与 `personal-chat-narrow.png` 为人工示例，宽屏和 390 px 窄屏检查通过。
- 未更改采集器、原微信数据或 TEXTVIEW；未提交代码。本次解决个人聊天的入口与阅读，不代表已恢复本机之外的历史记录。
