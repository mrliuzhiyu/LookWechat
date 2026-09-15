# LookWechat 独立应用与可嵌入内核

> 日期：2026-09-10
> 状态：✅ 独立基础版本已验收（实时微信读取另行实施）

## 发现与决策

旧项目为 Supabase 时代的 Python 同步原型，认证、上传与解析耦合。用户确定新名称 LookWechat，先独立做，保留以后接入 TEXTVIEW 记录模块的能力；最终产品边界尚未确定。

- 道：宿主可替换，采集与事实数据协议独立，本地数据优先。
- 术：React 界面 → Tauri 薄壳 → 无 Tauri 依赖的 Rust core；Python 只读取与规范化。
- 器：Cargo workspace、collector 包、v1 消息批次契约、SQLite、独立应用界面。
- 旧文件完整迁入 legacy/，不在新运行时执行。TEXTVIEW 仓库不改。
- 本机微信 4.1.13.12 实时读取尚无验证。第一阶段打通 JSON / 已解密 SQLite 快照导入与本地资料管理。

## 验收标准

- [x] 类型检查、前端构建：`npm run type-check`、`npm run build`
- [x] 契约与导出测试：`npm test`（2 项）
- [x] Python 解析、快照、协议测试：`npm run test:collector`（6 项，含 WAL 与解压上限）
- [x] Rust 入库、去重、进度、搜索、收藏、导出：`cargo test -p lookwechat-core`（4 项）
- [x] 桌面壳编译：`cargo check -p lookwechat-desktop`
- [x] Windows 桌面可执行文件构建：`cargo build -p lookwechat-desktop`（开发构建；安装包与原生窗口交互仍需单独验收）
- [x] 浏览器验证空态、示例导入、中文搜索、过滤、收藏、JSON 导出、窄屏；无运行时错误（Playwright 1 条完整流程）
- [x] 文档明确已实现与未实现能力、TEXTVIEW 接入点
- [x] 打包后采集进程烟测：`python scripts/smoke_sidecar.py`，示例导入和只读版本检测通过

## 验证发现与修复

- Vite 默认监听 Rust/PyInstaller 产物，Windows 下遇到正在运行的 build-script exe 出现 EBUSY 并退出。显式忽略 target/.venv/collector/.build/src-tauri/legacy 等非前端目录后，完整浏览器流程通过。
- 当前 Windows 环境下 Vitest forks worker 启动超时；配置为单个 threads worker 后正常执行全部断言。
- Rust 测试构造样例时清除 UI 演示数据自带的收藏，确保收藏测试初始条件独立。
- 截图：artifacts/welcome.png、artifacts/library.png、artifacts/mobile.png，已逐张目视核验。
- 原始 13 个文件迁入 legacy/ 并逐一核对 SHA-256，未运行旧认证/上传入口。

## 后续独立验收项

- 实时微信读取：4.1.13.12 适配、密钥获取、快照/WAL 一致性、媒体解密、权限生命周期。
- 安装包完整验收、升级签名、托盘、增量调度。
- TEXTVIEW 接入：确认记录契约和界面边界后单独实施。
