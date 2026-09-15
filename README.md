# LookWechat

微信内容收集、整理与检索工具。先独立运行，保留将来接入 TEXTVIEW 记录模块的能力。

## 当前版本：0.1 本地资料库

在官方电脑微信登录后，桌面应用自动读取当前账号的本机数据。已接入普通/biz 消息、微信收藏和朋友圈本地时间线；消息保留原始数据，Rust 分批入库后确认进度，中断可重试。

- **聊天 / 资料 / 收藏 / AI** 四个入口，灰白两栏。打开默认显示个人聊天，个人、群聊、公众号、全部为可见分类并显示数量；会话展示头像、名称、最近消息与时间，正文用左右气泡区分对方和自己。支持搜索、原件打开、聊天上下文和分享出处。
- **AI 助手**：右上角设置模型 API 地址、密钥、模型名称和协议，支持 OpenAI 兼容 Chat Completions 与 Responses。Rig 在本机编排已导入账号的聊天查询（未登录且本机只有一个已导入微信账号时也可使用）、待办整理、带来源回答和 Markdown 文件生成，支持流式输出、停止和本地历史。远程 API 会收到相关聊天片段；密钥保存在系统凭据存储。暂无语义检索、媒体理解、附件正文分析、微信发送或系统命令。详见 [AI 接入记录](docs/AI_INTEGRATION_20260914.md)。
- 打开先显示已导入的本地聊天，再在后台读取微信新内容；无需等待本轮解密、图片恢复完成。首次升级会自动建立查询索引，原记录保留。
- 聊天向上滚动自动加载更早记录，每批 60 条，不再点击翻页；加载前后锚定正在阅读的消息，图片延迟展开时也保持位置。后台新消息追加时保留已展开的历史。
- 新消息由独立常驻通道持续跟进，目标每 2 秒检查本机消息库变化，入库后立即通知界面；图片恢复在另一通道进行。在聊天底部自动跟随新消息，上翻时显示「有新消息 · 回到最新」。首次建立连接需确认账号、查找密钥及准备快照，繁忙时检查间隔会延长；这不是微信网络推送。
- 聊天按本地日期分隔，顶部「日期」可选有记录的一天并显示数量；资料页「图片相册」按月排列图片，可选月份、下滑自动加载，放大后用按钮或左右方向键连续浏览并返回原聊天。时间未知的记录单独归类。
- 资料、收藏与相册不再显示上一页/下一页，每批 60 条自动续读；后台更新保留已展开范围和阅读位置，在顶部直接展示新内容，向下浏览时提示「有新内容 · 回到最新」。详情与相册切图不会替换底层列表。
- 视频点击直接播放，HEVC 自动生成带声音的兼容副本；语音从本机声音库读取，后台缓存后可离线播放。首次恢复或转码需要等待，缺失来源明确提示。
- 文件详情内置 PDF 连续阅读、文内搜索、文字选择复制和 TXT/Markdown 纯文本阅读，字体及解码资源本地打包；PDF 超过 32 MiB、文本超过 2 MiB 时改用系统程序打开。Office 文档通过系统关联程序查看，支持旧版 doc/xls/ppt；提供「在文件夹中显示」。本机缺失原件仍不能恢复，详情会说明如何补下载。范围与核验见 [文档阅读修复](docs/DOCUMENTS_20260914.md)。
- 附件读取、历史补全和图片恢复直接核验当前微信进程的数据库映射，避免旧账号核验每次长时间扫描；无法唯一确认当前账号时不继续读取。采集器改为随安装包展开运行依赖，减少反复启动解包；读取超过 5 秒显示等待时长，不能承诺所有附件秒开。图片缓存失效后可重新读取并查看具体错误；播放失败移除播放器时释放媒体。原件缺失界面提供补下载步骤。变更与交付范围见 [阅读体验优化](docs/READER_20260914.md)。
- 图片、文件、视频、语音、链接进入资料；普通短聊天、表情、系统消息留在聊天中。微信收藏与本地标记分开。
- 头像和图片自动恢复为本地缓存，会话和发送者显示真实头像；聊天、上下文及资料/收藏列表点击图片直接放大，关闭回到原位置，支持实际尺寸。优先较高清的本机版本；GIF/WebP 保留动画，WXGF 仅首帧，缺原图与恢复失败在查看器内提示。视频/语音已接入同层播放与本地缓存，引用、合并转发、位置、名片等有结构化展示；微信专有交互及缺失原件仍有边界。
- 群消息正文自动清理发送者协议前缀；名称优先备注和群内昵称。内置小表情支持中文/英文代码，自定义表情从已导入微信来源后台恢复并缓存，GIF/WebP 在气泡中直接播放，点开尚未恢复的表情可优先尝试读取；过期或不可用来源如实提示。
- 头像优先来自本机头像库，缺失时仅从微信记录中的官方头像 CDN 地址补取；不上传聊天内容。
- SQLite 只由 Rust 写入；Python 只读微信来源，不写应用库、不上传。应用库保留所有已提交消息，重复导入不覆盖本地标记。

本机 Windows 微信 **4.1.13.12** 已验证；未知版本不承诺兼容。历史独立核验为 20 个数据库解密、6,674 / 6,675 个聊天 DAT 解密核验成功，仍有 1 个缩略图未解密。**数据库解密成功不等于本机外的微信全部信息已恢复。** 新消息持续读取，历史资料与媒体周期补充；旧普通文字编辑和收藏删除尚无完整对账；历史非文字消息附件已自动重新关联。图片、头像与分类本轮实现和缺口见 [真实媒体验收](docs/VISUAL_LIBRARY_20260911.md)。视频/语音和复杂消息最新范围见 [媒体落地与验收](docs/MEDIA_PLAYBACK_20260913.md)。详见 [当前架构](docs/ARCHITECTURE.md) 和 [本地解密结果](docs/LOCAL_DECRYPTION_20260911.md)。

网页预览仅展示 6 条人工示例，真实数据保存在桌面端，不会通过网页接口暴露。

2026-09-11 首次资料库验收：137,042 条本地记录入库，图片原件与打包采集器抽样通过；完整范围和附件缺口见 [验收记录](docs/LIVE_LIBRARY_20260911.md)。

## 启动

依赖：Node.js 22.12+、Python 3.11+。桌面开发另需 Rust stable、Windows C++ 构建工具与 WebView2。

```powershell
npm install
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e 'collector[build]'
```

只看界面：

```powershell
npm run dev
# http://127.0.0.1:1421
```

桌面开发（从项目根运行）：

```powershell
npm run desktop:dev
```

构建安装包：

```powershell
npm run desktop:build
```

启动脚本会使用项目 `.venv`，必要时构建 sidecar，并查找已安装的 Rust 工具链；Windows 下统一处理 `Path`/`PATH`，保留系统路径并传递当前 Node 工具目录。可通过 `LOOKWECHAT_PYTHON` 指定 Python。Python sidecar 随安装包分发，用户不需要安装 Python。编译的 sidecar 必须与 Rust 目标平台一致。开发模式与网页预览共用 1421 端口，请先停止单独运行的 `npm run dev` 再启动桌面开发。

桌面数据库保存在系统应用数据目录 `local.lookwechat.desktop/lookwechat.sqlite3`；不是微信原始库。当前应用数据库是普通 SQLite，不提供额外静态加密；依赖当前操作系统账号的文件访问权限。

桌面编译检查可运行 `npm run desktop:check`，与启动脚本共用 Rust 工具链查找和 sidecar 准备。移动项目目录后，如果 Tauri 提示旧路径中的权限文件不存在，运行 `npm run desktop:repair`：仅清理项目 `target` 中 Tauri 及相关插件、桌面宿主的构建缓存，再执行编译检查，不触及应用数据。自定义 Cargo target 目录会停止自动修复。

## 导入与导出

主流程不需要手填账号、选数据库或点击同步。运行桌面应用，在电脑微信完成登录即可；首次读取可能需要数分钟，期间可以先查看已入库部分。

文件导入能力保留在 Python/Rust 层：LookWechat v1 JSON、归档与已解密文件传输助手 SQLite 快照。旧快照适配器不代表实时适配范围。JSON 导入最多 16 MB / 100 个流 / 10,000 条记录。

右上角菜单导出当前筛选结果，单次最多 10,000 条。JSON 保留来源与 raw 扩展，可重新导入；Markdown 供阅读。资料视图导出合并后的代表记录，查看完整消息或分享出处请使用聊天视图。当前检索为字面子串匹配，不含语义搜索。

## 项目结构

```text
src/                       React 界面与宿主适配层
src-tauri/                 独立 Tauri 宿主、原生文件选择、采集进程管理
crates/lookwechat-core/    可嵌入 Rust 内核：契约、存储、查询、导出
crates/lookwechat-agent/   独立 Rig Agent：模型配置、查询工具、任务历史
collector/                可独立执行的 Python 采集包
contracts/                跨宿主数据契约
fixtures/                 人工编写的示例数据
docs/                     当前架构与路线图
legacy/                   原 Python 项目完整历史备份，禁止作为新运行时调用
references/               历史讨论，仅供溯源
```

## 验证

```powershell
npm run type-check
npm test
npm run build
.\.venv\Scripts\python.exe -m unittest discover -s collector/tests -v
cargo test -p lookwechat-core
cargo check -p lookwechat-desktop
npx playwright test
```

浏览器检查需要 Playwright Chromium：缺失时执行 `npx playwright install chromium`。

架构与接入边界见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，后续工作见 [docs/ROADMAP.md](docs/ROADMAP.md)。原项目记录见 [references/20260707-wechat-sync-revive-new-backend.md](references/20260707-wechat-sync-revive-new-backend.md)。项目目录为 `C:/Users/33973/Desktop/JoySpace/LookWechat`，产品与代码包名称使用 LookWechat / lookwechat。
