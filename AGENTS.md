# LookWechat

- 使用中文与用户沟通。
- 产品名 LookWechat，包名 lookwechat；项目位于 `C:/Users/33973/Desktop/JoySpace/LookWechat`。用户已确定先独立做，未来可接入 TEXTVIEW 记录模块，最终产品边界尚未确定。
- 先读 README.md 和 docs/ARCHITECTURE.md。不得把规划能力描述成已实现。
- React + TypeScript + Tailwind；Tauri 2 为薄桌面壳；crates/lookwechat-core 为无 Tauri 依赖的 Rust 数据内核；collector 为独立 Python 采集包。
- src/ 通过 services/backend.ts 访问宿主；核心契约见 contracts/record.schema.json。不可把 TEXTVIEW auth、memos、Supabase 字段耦合进核心。
- 数据库仅由 Rust 写入。Python 只读取来源并返回规范化批次，不写应用数据库、不上传。
- legacy/ 为完整历史备份，不得执行旧登录/上传入口，不得在新运行时引用。TEXTVIEW 仓库不改。
- 微信正文与密钥不得写入日志或测试样例；使用人工编写的测试数据。用户于 2026-09-10 明确要求登录微信后自动导入所有信息，当前产品方向为自动读取已登录账号的本地会话，未支持内容必须如实显示；不得把其他未登录账号的历史目录当作当前账号。
- 界面采用极简灰白，不使用彩色竖条或装饰卡片；主流程不要求手填账号、选快照或点击同步。
- 用户于 2026-09-15 确定 AI 交互方向：检索、列表、原文、上下文和报告在同一个 AI 对话内完成，不依赖跳转微信解析页面。未来 TEXTVIEW 可保留电脑记录框并增加“今天干了啥”统一查询框；当前先完善 LookWechat，电脑记录与 TEXTVIEW 接入仍属规划。
- 基础检查：npm run type-check、npm test、npm run build、npm run test:collector、cargo test -p lookwechat-core。
- `references/` 是历史讨论，其中相对路径原本指向 TEXTVIEW 主仓库，部分在本独立目录不可用；历史方案不能视作当前实现。
- 已排除 debug_*.json 调试消息数据。不要提交本地认证文件、配置密钥、微信数据库或消息导出。
- 用户明确要求提交时才执行 Git commit/push。
