---
status: historical
type: reference
verified: 2026-09-11
superseded_by: LOCAL_DECRYPTION_20260911.md
---

> 这是初次读取验证的历史记录。同日后续已打通数据库与绝大部分附件解密，当前结果见 [本地解密结果](LOCAL_DECRYPTION_20260911.md)。以下失败结论不代表当前实现。

# 本机真实微信读取范围验证

结论：已识别正在使用的真实微信账号目录，部分本地附件可读取；尚未取得可验证的数据库密钥，聊天正文、联系人、微信收藏、朋友圈和语音消息未读出。此结论来自 2026-09-10 夜间至 09-11 的本机只读诊断，不是示例数据，也不代表已完成自动导入。

## 当前账号与数据库

- 微信 Windows 4.1.13.12，一个主进程、多个辅助进程。
- 本地发现 3 个账号目录。通过 Windows Restart Manager 的资源占用查询确认：只有其中 1 个目录的数据库被当前微信主进程占用，其他两个目录不作为当前账号查询。
- 当前账号有 20 个数据库，约 209.5 MiB。包含 message、biz_message、contact、favorite、sns、media 等来源。
- 这 20 个文件均无普通 SQLite 文件头；只读、immutable 模式查询均返回 SQLITE_NOTADB；成功读取 schema 的数据库数为 0。
- 未取得解密后的数据库快照或验证 WAL。因此无法统计真实消息总数、完整时间跨度或会话数量，也无法核对完整消息与附件关联。

## 密钥获取实际尝试

| 方法 | 本机结果 | 解释 |
|---|---|---|
| 主进程 raw-key 字面量与 UTF-16 形式扫描 | 读取约 1.31 GB 内存、3,684 个区域，无读取失败，22.73 秒完成，候选 0 | 不是权限不足或本次扫描超时；不代表所有可能密钥结构都不存在 |
| 扩展十六进制候选扫描 | 50 秒内读取约 654 MB，候选 7,255，SQLCipher 4 常规页 MAC 校验通过 0 | 本轮达到时间上限；候选值不是已确认密钥 |
| 二进制盐值与指针关联探测 | 盐值位置 132，指针引用 91，测试 7,475 个候选组合，通过 0 | 两轮分别限时 60/90 秒，未扫描完全部关联；探索性结构假设未获验证 |
| 常见 codec 内存结构签名 | 完整扫描约 1.31 GB，签名命中 0 | 当前版本没有匹配此常见结构；不能据此宣称不可破解或所有方法均失败 |

仅使用本机读取权限；未提权、未注入、未重启微信、未执行旧上传代码。没有保存密钥、内存转储、聊天正文或联系人资料。报告中只记录统计与状态。

## 真实附件读取

严格的消息附件目录 `msg/` 下共有 **7,182 个文件**，它们不是 7,182 条消息，可能包括缩略图和同一附件的多个版本。

| 类型 | 文件数量 | 本次验证 |
|---|---:|---|
| `.jpg` | 387 | 抽样 10 个，10 个成功完整解码 |
| `.png` | 2 | 2 个均成功完整解码 |
| `.pdf` | 32 | 抽样 5 个，5 个打开成功，其中 4 个首页可提取非空文字；另一个不据此判损坏，可能没有文本层 |
| `.mp4` | 66 | 抽样 5 个，5 个首帧成功解码；没有验证完整时长、音轨或每一帧 |
| `.docx` | 7 | 7 个 ZIP 校验通过，7 个正文 XML 可读取 |
| `.xlsx` | 3 | 3 个 ZIP 校验通过，3 个工作表 XML 可读取；未做公式重算或渲染验收 |
| `.dat` | 6,674 | 抽样 100 个均为加密 DAT V2，未解密 |
| 其他 | 11 | 包括 2 个 exe 与 9 个无扩展名文件；没有执行任何附件程序 |

整个账号目录排除 db_storage 后，扫描到 10,790 个缓存/资源/附件文件，约 1,332.2 MiB。按文件头识别到 8,684 个 DAT V2、1,137 个 JPEG、205 个 PNG、67 个 MP4/ISO 媒体、32 个 PDF、10 个 ZIP/Office、655 个其他文件。这个范围包含头像、缩略图、临时缓存等，不能计为可导入的聊天信息数量；产品能力判断优先使用上面的 msg/ 范围。

这些原件可以独立读取，但在消息数据库未解密前，不能可靠地还原发件人、群聊、发送时间、引用关系，不能视为完整微信消息导入。抽样成功不等于每个文件都有效；没有将附件上传、展示或复制进 LookWechat 资料库。

## 保留的工程结果

- `collector/lookwechat_collector/live_keys.py`：独立只读诊断函数、主进程识别、限时扫描、扫描覆盖统计、SQLCipher 4 页 MAC 校验。未挂到自动导入循环，不将实验能力作为正式支持。
- `collector/tests/test_live_keys.py`：人工页面的密钥/页号/盐值/篡改拒绝测试，以及非 Windows 平台隔离。
- `artifacts/live-read/`：忽略提交的本机诊断脚本、账号路径定位结果与统计 JSON。账号路径仅用于本次本地验证，不在公开文档中展开。
- 浏览器仍是明确标识的示例模式；本次没有用可读附件伪装聊天导入成功。

证据文件：[数据库结果](../artifacts/live-read/database-results.json)、[消息附件统计](../artifacts/live-read/media-results.json)、[文档视频读取结果](../artifacts/live-read/document-video-results.json)、[全部本地资源统计](../artifacts/live-read/media-inventory.json)。

诊断额外使用当前虚拟环境中的 Pillow 12.3.0、pypdf 6.18.0、PyAV 16.1.0；它们未加入产品运行时依赖。psutil 的句柄枚举遇到已删除文件路径/耗时问题，最终账号识别采用 Windows Restart Manager 查询。

## 下一步技术阻塞

需要针对 4.1.13.12 的实际密钥生命周期或存储结构继续适配，并以真实数据库页校验和 WAL 一致性验证作为通过标准。得到可靠数据库读取后，再做会话/联系人解析、消息与原件关联、DAT V2 解密、批量与增量导入。在此之前，不承诺“登录即可导入所有信息”。

原理参考：[微软 RmGetList](https://learn.microsoft.com/en-us/windows/win32/api/restartmanager/nf-restartmanager-rmgetlist)、[VirtualQueryEx](https://learn.microsoft.com/en-us/windows/win32/api/memoryapi/nf-memoryapi-virtualqueryex)、[SQLCipher 官方加密与完整性设计](https://www.zetetic.net/sqlcipher/design/)、[SQLite WAL 格式](https://www.sqlite.org/fileformat2.html#walformat)。参考解释了诊断方法；实际可读结论仅来自本次本机验证。
