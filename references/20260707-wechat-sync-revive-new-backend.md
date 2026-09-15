# 微信消息同步：复活 wechat-sync 内核，重接当前桌面端记录管道

> 日期：2026-07-07
> 状态：✅ 已归档为方向存档（2026-07-26）：从未动工——`wechat-sync/` 四个内核文件（wechat_db.py 内存扫描+SQLCipher / image_decrypt.py / message_parser.py / media_handler.py，约 1550 行战略资产）完好保留在仓库，但**全仓零现役代码引用**（desktop/src-tauri、server/app、src 三处 grep 均无命中），接入层仍是废弃的 Supabase 直连。issue 自身停在「待期二细化」「倾向先复活验证价值」。与「视频解析形态已定先不做」同类：方向与技术路线已想清楚（内核复用 + 只重写接入层 + Tauri sidecar 形态），真要动手时以本文档为起点另立新 issue，无需占用 open 队列。
> 关联 commit：（完成后填写）
> 关联：
> - [wechat-sync/README.md](../../wechat-sync/README.md)（内核现状 + 旧版重启路径，本 issue 校正其后端目标）
> - [20260624-desktop-wechat-search-reader-sync](20260624-desktop-wechat-search-reader-sync.md)（**边界**：那个是"搜外部公众号内容"，本 issue 是"抓用户自己微信里的散乱信息"——两套，共享"桌面端采集 → 回流 web"主线）
> - [20260618-desktop-reuse-web-frontend](20260618-desktop-reuse-web-frontend.md)（桌面端定位权威：Tauri 复用 web + 记录捕获中心）
> - [20260704-workreview-parity-plan](20260704-workreview-parity-plan.md)（记录捕获中心的采集/回流底座，微信内容是又一个数据源）

---

## 一、问题发现

**现象**：仓库根 [wechat-sync/](../../wechat-sync/) 的微信消息抓取工具**内核完好但整体不可用**——`api_client.py` 顶部已自标 `DEPRECATED`，直连的是 2026-Q1 已废弃的 Supabase Auth（`/auth/v1/otp`、`/auth/v1/verify`、`/auth/v1/token`）+ Supabase REST（`/rest/v1/memos`）。登录拿不到 token、写入打到不存在的端点，管道从头断到尾。

**为什么值得复活**：微信是用户散乱信息的重要沉淀源（转发文章、文件传输助手自留、随手想法），正是记录捕获中心的价值来源之一。而内核代码是**战略资产、网上资料稀缺、从零写至少两周**：

- `wechat_db.py`（603 行）— Weixin.exe 进程内存扫描 + HMAC-SHA512 验 SQLCipher key + 微信 4.0 DB schema
- `image_decrypt.py`（189 行）— `.dat` 图片 XOR 解密
- `message_parser.py`（405 行）— 文本/链接/文件/小程序/图片 类型解析
- `media_handler.py`（353 行）— 媒体文件处理

这四个文件与后端无关，纯本地解密/解析，**完全可复用，不重写**。

**道（原则）**：桌面端 = 内容采集终端（用 web 给不了的能力把外部内容拉进用户空间）；记录数据**本地优先（SQLite）+ 选择性回流云**。微信内容是记录捕获中心的又一个数据源，须走**当前**回流管道，不能复活旧的 Supabase 直插。

**术（策略）**：
- **保留 4 个内核文件不动**，只重写**接入层**（认证 + 落库）。
- ⚠️ **不复用旧的 `memos` 表**——README 里写的"DB 直接写 `memos` / `documents`"是 Supabase 时代的路径，现已作废。微信内容应作为**记录条目**进当前记录管道：本地 SQLite 优先，回流走既有回流契约（`textview_desktop` / `textview-session-`，见 CLAUDE.md 命名收尾条）。
- **认证换成新后端**：FastAPI + 自签 JWT，登录走当前 auth 路由（邮箱 OTP → `verify-otp`），token 由桌面壳推送/续期（对齐旧 daemon 的"Electron 推送 token"设计，现改 Tauri）。
- **接入形态**：旧版是独立 Python 守护进程（`daemon.py`，stdio JSON 协议）+ Electron 壳。现桌面端已是 Tauri，需决策：(a) Python 守护进程保留、Tauri sidecar 拉起（改动小，但多一个 Python 运行时）；(b) 内核逻辑移植进 Rust（重，但与采集层同构、无额外运行时）。**倾向 (a) 先复活验证价值**，(b) 作为后续优化——内存扫描/SQLCipher 这类逻辑移植 Rust 成本高，先别为架构纯洁性堵住产品验证。

**器（实现，待期二细化）**：
- 重写 `api_client.py` → 调当前 server API + JWT（send_otp/verify_otp/refresh 全换端点，save_memo 换成写记录管道的端点/本地 SQLite）。
- `daemon.py` 的 token 推送协议对接 Tauri（原 Electron IPC 信道 → Tauri command/event）。
- 桌面壳侧：capability 注册（check/install/stop 生命周期）+ 登录自动启动/登出停止（旧版在 authStore，现迁 Tauri 侧）。
- Web 连接器页面：旧版有"未连接/已连接"引导页（`PlatformAuthSection.tsx`），复用其隐私文案（"仅读取文件传输助手，不访问私人聊天"）。

**涉及文件**（预估，期二核实）：
- `wechat-sync/api_client.py` — 重写（认证 + 落库）
- `wechat-sync/daemon.py` — token 协议对接 Tauri
- `wechat-sync/wechat_db.py` / `image_decrypt.py` / `message_parser.py` / `media_handler.py` — **不动**（内核复用）
- `desktop/src-tauri/src/` — sidecar 拉起 + token 推送 + capability
- `src/` — 连接器引导页（若复用 web 前端已有登录态）

---

## 二、验收标准

### AC-1: 内核可独立跑通（离线自测）
- [ ] `python main.py --test` 能扫出微信 key、打开加密 DB、读到文件传输助手消息（不依赖后端）
- **检查命令**：`cd wechat-sync && python main.py --test`
- **通过标准**：输出 key 提取成功 + DB 连接成功 + 读到 N 条消息

### AC-2: 认证走当前后端
- [ ] `api_client.py` 无任何 Supabase 端点残留（`/auth/v1/*`、`/rest/v1/*`、`supabase.co`、`SUPABASE_ANON_KEY`）
- **检查命令**：`grep -rniE "supabase|auth/v1|rest/v1" wechat-sync/api_client.py`
- **通过标准**：零命中
- [ ] 登录走当前 OTP 流程，拿到自签 JWT，能通过 server 鉴权

### AC-3: 落库走当前记录管道（非 memos）
- [ ] 微信消息进本地 SQLite（本地优先），回流用 `textview_desktop` 契约值
- **检查命令**：`grep -rn "memos" wechat-sync/`
- **通过标准**：无写 `memos` 表的调用（README 历史说明除外）
- [ ] 一条转发到文件传输助手的消息，能在记录页看到

### AC-4: 桌面壳集成（Tauri）
- [ ] 登录后守护进程自动启动、登出停止、token 到期由壳推送
- [ ] capability check/stop 生命周期完整

### 全局
- [ ] `npm run type-check` 无错误
- [ ] 桌面端 `cd desktop/src-tauri && cargo test` 通过（若移植 Rust 或改采集层）
- [ ] `desktop/**` 改动时 `ci.yml`+`deploy.yml` 的 paths-ignore 已含 `desktop/**`（CI 铁律）
- [ ] 不引入新的 console.error
- [ ] 现有功能不受影响

---

## 三、实现记录

（写代码过程中补充）

**待 Joy 拍板的分叉点**：
1. 接入形态 (a) Python sidecar 还是 (b) 移植 Rust —— 建议先 (a) 验证价值。
2. 落库粒度：微信消息进独立表还是复用记录活动表？（对齐记录捕获中心的 schema，期二核 `20260704-workreview-parity-plan` 的数据面）
3. 隐私边界：是否只同步"文件传输助手"（旧版承诺），还是开放选择联系人？（合规 + 用户信任，倾向维持只读文件传输助手）

---

## 四、验收结果

| AC | 结果 | 日期 |
|----|------|------|
| AC-1 | | |
| AC-2 | | |
| AC-3 | | |
| AC-4 | | |
| 全局 | | |

**改动文件**：
| 文件 | 类型 |
|------|------|
| | |
