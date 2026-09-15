---
status: active
type: reference
verified: 2026-09-11
---

# 当前账号本地解密结果

本机微信 4.1.13.12 的 **20 个数据库全部解密成功**。聊天附件目录 6,675 个 DAT 中，6,674 个已解密并完成图片或首帧解码；1 个缩略图未通过解密校验。不能宣称所有文件 100% 成功，也不等于产品已完成自动导入。

## 范围与计数

Windows Restart Manager 只读查询确认当前微信使用的一个账号目录。没有读取另外两个未登录账号的数据库内容。微信保持运行，消息与文件数会增长；各库分别取得稳定快照，不宣称跨全部数据库的同一事务时点。

最终数据库验证时间：2026-09-11 05:37:39 UTC。

| 项目 | 结果 |
|---|---:|
| 数据库密钥与解密 | 20 / 20 |
| 普通数据库完整性检查 | 17 / 17 |
| 搜索索引库物理表完整性检查 | 3 / 3，共 89 张物理表 |
| 普通消息分片中的 Msg 表记录 | 127,988 |
| 公众号等业务消息分片中的 Msg 表记录 | 8,608 |
| 消息表记录合计 | 136,596 |
| contact 表记录 | 19,853 |
| SessionTable 记录 | 880 |
| VoiceInfo 记录 | 1,049 |
| SnsTimeLine 记录 | 105 |

contact 数量包含微信内部维护的联系实体，不能当成好友人数；会话表数量、消息表数量和消息行数含义不同。语音已取得可读数据库中的记录，不代表本轮已逐条转成可播放音频。朋友圈是本地留存记录，不代表微信服务器或手机中的全部历史。收藏数据库已解密并通过检查，业务字段尚未接入产品。

所有库均对源 DB/WAL/SHM 连续两次读取比对，并核对 WAL 校验和、提交边界、代际盐与 SHM 的当前提交帧数。最终快照的 WAL 当前提交帧数均为 0；较早 session.db 验证曾正确合入 4 个有效提交帧。旧世代尾部不作为当前消息，不能按 WAL 文件长度强行合并。

搜索索引使用微信专用 MMFtsTokenizer。使用 APSW 加载一个**一旦调用即报错**的分词器占位，仅开放已有物理表检查与无需分词的读取，实际调用次数为 0。原始索引与 schema 没有修改。未实现微信原生分词、拼音检索和索引语义完整性检查；不以普通分词器替换后声称兼容。

## DAT 全量核验

聊天附件目录 msg/ 的一次全量清点为 6,675 个 DAT：

| 解密后格式 | 成功数 | 验证方式 |
|---|---:|---|
| JPEG | 5,374 | 完整图片解码 |
| PNG | 512 | 完整图片解码 |
| MPO | 2 | 主图解码 |
| WXGF | 783 | HEVC 首帧解码；未验证全部动画帧 |
| HEIC | 3 | HEIF 图片解码 |
| 未解密缩略图 | 1 | 当前候选未通过填充/格式校验 |

最初 6 个 WXGF 解码失败来自把容器中的相似字节误识别成 HEVC 起点。现按基础层 VPS/SPS/PPS 参数序列定位，6 个重新验证均通过。HEIC 通过 pillow-heif 读取，保留实际格式，不伪装成 JPEG。

整个当前账号目录（排除 db_storage）检测到 8,686 个 V2 加密文件，其中 8,685 个通过解密填充检查及格式识别。包含 7,290 个 JPEG 类头（含 MPO）、518 个 PNG、783 个 WXGF、3 个 HEIC、88 个 UTF-8 文本和 3 个 JSON。账号缓存范围内的 JPEG/PNG 未全部做像素解码；不能把全部资源数当消息数。

DAT 没有提供本实现可验证的密码学认证标签，填充、格式和解码检查与数据库页 HMAC 是不同强度的证据。

## 唯一剩余解密失败

一个 11,788 字节的 V2 缩略图（AES 段声明 1,024 字节）未通过当前密钥的解密检查。对应目录没有同名原图/大图。另做完整主进程候选扫描，读取约 1.31 GB、验证 29,458 个候选，未超时、未恢复有效密钥。

这可能涉及不同密钥或文件损坏，目前不能确定原因。若当前本机没有对应密钥或可用原件，需要从仍保存该内容的微信设备补齐来源，不能凭扫描失败宣称已经恢复。失败文件路径只保留在本机忽略提交的诊断目录，不在文档中展开。

## 已落地的代码

- live_keys.py：WCDB 配置对象候选发现、逐库 HMAC 校验、当前账号图片配置派生。密钥仅驻留诊断进程，不写 JSON/日志。
- sqlcipher.py / snapshot.py：只读稳定快照、SQLCipher 4 页面解密、WAL 校验与已提交页合并。
- media_crypto.py：DAT V2 分段解密与严格填充检查、WXGF HEVC 参数序列定位。
- windows_accounts.py：Restart Manager 只读账号占用查询，不调用关闭/重启接口。
- scripts/validate_local_wechat.py：可重复执行的数据库验证，只输出计数/状态；不会写入产品资料库。

显式诊断命令（保持官方微信登录）：

```powershell
.venv/Scripts/python.exe -m pip install -e 'collector[validation]'
.venv/Scripts/python.exe scripts/validate_local_wechat.py --output artifacts/live-read/latest-database-results.json
```

诊断器默认检查 Documents/xwechat_files，其他自定义数据目录尚未适配。Windows CIM 查询偶尔超时会明确失败；开发诊断允许指定刚确认的主进程 PID，仍须通过账号文件占用验证。它不是产品的常规用户操作流程。

## 产品边界与验证

本轮解密在进程内完成，没有修改微信源数据、保存明文密钥、写入 LookWechat 资料库或上传内容。网页仍为人工示例；auto_sync 尚未连接这套读取模块。实际自动采集、附件入库关联、完整消息类型保留、增量确认与恢复仍待实现。

Python 人工数据测试覆盖错误密钥、损坏页、WAL 未提交/旧世代/损坏尾部、SHM 不一致、账号隔离、DAT 边界、WXGF 容器误判。测试不使用真实聊天或密钥。最新运行结果见 issue 验收记录。

本机证据：artifacts/live-read/final-database-results.json、image-decryption-results.json、image-all-inventory-results.json、image-failure-analysis.json、fts-compat-results.json、special-media-results.json、wxgf-recheck-results.json、remaining-media-results.json。均被 Git 忽略。

实现参考：[WCDB 配置结构适配参考（固定版本）](https://github.com/fanyuantaier/wechatauto-replica/blob/798989c9b61066c120b59ceba636b557b776ff7f/wechatauto/db.py)、[媒体密钥派生与 DAT 布局参考](https://github.com/fanyuantaier/wechatauto-replica/blob/798989c9b61066c120b59ceba636b557b776ff7f/wechatauto/media.py)、[SQLCipher 官方设计](https://www.zetetic.net/sqlcipher/design/)、[SQLite WAL](https://www.sqlite.org/fileformat2.html#walformat)、[APSW FTS5 接口](https://rogerbinns.github.io/apsw/textsearch.html)。当前版本的兼容性结论来自上述本机实测，不由参考项目的宣传范围推断。
