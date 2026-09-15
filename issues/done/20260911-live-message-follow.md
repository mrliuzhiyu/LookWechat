# 新消息持续跟进

状态：✅ 已验收

用户截图显示微信已有新消息而 LookWechat 尚未跟进。当前消息→资源串行，结束后冷却 120 秒，且每轮重新查密钥/解密，前端轮询另加延迟；消息列表也不会在底部自动跟随追加。

- [x] 独立常驻消息通道，周期检查变化库，不等待图片整理；账号变化/退出终止会话。
- [x] 进程内密钥/解密缓存不落盘，页认证与快照/WAL校验保持；入库确认后才推进游标。
- [x] 新消息入库事件直接触发界面更新；底部跟随，上翻阅读不强制跳动。
- [x] 实测当前库变化→入库→界面延迟，明确与官方网络推送的区别。
- [x] 回归测试、打包采集器与真实原生运行通过，更新文档。

实现决策：常驻 watch 与全量/媒体通道单飞隔离；使用当前微信的数据库映射做每轮账号归属校验，替换反复 Restart Manager 注册查询；仅内存缓存已认证页，仍校验稳定快照/WAL/SQLite。Rust 快通道只插入新行，并用独立 wechat:watch cursor 避免跳过完整通道的附件补全。新增事件不携带正文。前端合并事件与尾随刷新，空闲状态不触发全库重读。

验收命令：`npm run type-check`、`npm test`、`npm run build`、`npm run test:collector`、`cargo test -p lookwechat-core`、`cargo build -p lookwechat-desktop --bin lookwechat-desktop`、`npm run test:e2e -- tests/e2e/live-follow.spec.ts`。原生：`node scripts/verify_live_updates.mjs`；打包：`python scripts/build_collector.py` 与 `python scripts/verify_live_sidecar.py`。仅保留聚合指标，不记录真实内容或密钥。

真实观察：40 秒内 10 批消息、当前聊天更新 6 次，检测变化至界面刷新 3.3–6.1 秒；另一轮 4 批为 2.0–5.0 秒，界面错误 0。打包读取 37 条增量成功。初次准备、微信落盘及两次检查之间的等待不在该时延内，明确为本机近实时读取。详见 scripts/bench/baseline.md。

最终结果：40 个 Python、14 个 Rust core、11 个前端单元测试通过，前端与桌面构建通过。日期/相册/资料原有 5 个端到端流程通过，新增跟随流程通过（含同秒新增记录不位于排序末尾）。独立 cursor 在真实库出现 6 个流；最终原生 4 批、当前聊天更新 1 次，检测到前端刷新 1911–2944 ms、错误 0。此前一次检测到 1 条未分类 console 错误，重载诊断及最终连续复测未复现，未据此声称已修复未知原因。
