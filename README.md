# LookWechat

本地优先的电脑端微信资料整理、全文检索与 AI 问答工具。

> **免责与合规声明**：本项目仅供本地存储原理研究、密码学工程学习与个人本机数据整理使用。软件仅在用户本机已登录官方微信的前提下执行只读读取，**严禁用于未经授权获取、分析、传播他人隐私数据或任何违反法律法规与软件服务协议的用途**。

![LookWechat 界面预览（联系人、头像与账号标识已脱敏打码）](docs/assets/preview.png)

---

## 为什么做这个项目

日常工作和生活中，大量关键决策、合同附件、备忘记录都分散在微信的个人聊天、群聊和收藏里。在本地 AI 工具逐渐普及的今天，我们希望在**不修改微信原始文件、不上传整库隐私**的前提下，探索一种克制、透明的本地资料库形态：

- 把本机已登录微信账号的聊天、图片、文件、语音、视频、收藏与本地朋友圈时间线整理成可检索的本地资料库；
- 支持按日期定位、全文搜索以及跨附件（PDF / TXT / Markdown）正文检索；
- 接入用户自备的 OpenAI 兼容模型接口，在本机编排「今天干了啥」每日回顾、待办整理与带原文来源的问答。

---

## 核心能力

- **聊天 / 资料 / 收藏 / AI 四视图**：区分个人聊天、群聊与公众号；图片、文件、视频、语音、链接自动归入资料视图，支持原件打开、聊天上下文跳转与相册按月浏览。
- **全文检索与附件正文搜索**：Rust 侧维护本地 SQLite 全文索引，支持字面子串匹配与短词回退；内置 PDF 连续阅读、文内搜索及 TXT / Markdown 纯文本阅读，AI 支持按需检索 PDF / TXT / Markdown 正文并标注页码与来源。
- **本地 AI 助手**：支持 OpenAI 兼容的 Chat Completions 与 Responses 协议，模型密钥保存在系统凭据存储中；可离线切换本机已导入的历史账号资料库，支持流式输出与 Markdown 报告生成。
- **多账号切换与持续跟进**：右上角头像可切换本机已导入资料库；登录官方微信后，独立只读通道按约 2 秒间隔检查本机消息变化，图片与媒体在独立通道后台恢复缓存。

---

## 隐私、安全与边界

本项目在架构上严格限定只读与最小权限边界：

- **严格只读，不碰原文件**：Python 采集层只读微信本地数据，不修改任何微信源数据库或附件，也不直接写入应用库；应用库（`local.lookwechat.desktop/lookwechat.sqlite3`）仅由 Rust 内核写入。
- **密钥不落盘**：运行态通过只读核验确认的密钥仅驻留于当前进程内存，不写入 JSON、日志或任何配置文件。
- **账号映射隔离**：先通过 Windows 进程文件映射 / Restart Manager 只读查询确认当前已登录微信进程实际占用的账号目录，无法唯一确认时不继续读取，不跨账号触碰未登录目录。
- **数据去向透明**：除用户主动配置并触发远程 AI 接口时会发送相关聊天片段、以及本机缺失头像时从官方头像地址补取外，不向外部上传聊天内容。
- **已知边界与验证范围**：
  - 当前已在 **Windows 微信 4.1.13.12** 上完成实测验证（20/20 数据库解密并通过完整性检查，6,674 / 6,675 个聊天 DAT 核验成功，1 个缩略图未通过填充校验）；未知微信版本不承诺兼容。
  - 本机缺失原件无法凭空恢复；暂无语义向量检索、媒体内容理解、Office 正文解析、微信消息发送或系统命令执行。
  - 详细实测与技术边界见 [docs/LOCAL_DECRYPTION_20260911.md](docs/LOCAL_DECRYPTION_20260911.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 快速开始

### 环境依赖

- **网页界面预览**：Node.js 22.12+
- **完整桌面端开发 / 构建**：另需 Python 3.11+、Rust stable、Windows C++ 构建工具与 WebView2

### 安装依赖

```powershell
npm install
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e 'collector[build]'
```

### 运行与构建

```powershell
# 仅启动前端网页预览（仅包含 6 条人工示例数据，http://127.0.0.1:1421）
npm run dev

# 启动桌面端开发模式（请先停止单独运行的 npm run dev）
npm run desktop:dev

# 构建 Windows 安装包（Python sidecar 随安装包分发，终端用户无需单独安装 Python）
npm run desktop:build
```

> 桌面编译检查可运行 `npm run desktop:check`；移动项目目录后如遇 Tauri 路径缓存异常，可运行 `npm run desktop:repair`（仅清理构建缓存，不触及应用数据）。

---

## 项目结构

```text
src/                       React 界面与宿主适配层
src-tauri/                 Tauri 桌面宿主、原生文件选择与采集进程管理
crates/lookwechat-core/    Rust 核心库：数据契约、SQLite 存储、查询与导出
crates/lookwechat-agent/   Rig AI Agent：模型配置、本地查询工具与对话历史
collector/                 Python 只读采集与本地解密模块（SQLCipher 4 / WAL / DAT V2 / WXGF）
contracts/                 跨语言数据契约定义
fixtures/                  人工编写的示例数据（用于网页预览与自动化测试）
docs/                      架构说明、解密实测记录与演进文档
```

---

## 自动化验证

```powershell
npm run type-check
npm test
npm run build
.\.venv\Scripts\python.exe -m unittest discover -s collector/tests -v
cargo test -p lookwechat-core -p lookwechat-agent
cargo check -p lookwechat-desktop
npx playwright test
```

> 浏览器端到端测试依赖 Playwright Chromium，缺失时可执行 `npx playwright install chromium`。

---

## 延伸文档

- [架构设计](docs/ARCHITECTURE.md)
- [本地解密实测与边界记录](docs/LOCAL_DECRYPTION_20260911.md)
- [AI 工作区与跨附件正文搜索](docs/AI_WORKSPACE_20260915.md)
- [多账号切换说明](docs/ACCOUNT_SWITCHING_20260916.md)
- [路线图](docs/ROADMAP.md)

---

## 免责声明

请严格遵守《中华人民共和国网络安全法》《中华人民共和国数据安全法》《中华人民共和国个人信息保护法》及相关软件的服务协议。本项目按原样提供，作者不对任何因不当使用或违规用途产生的后果承担责任。
