---
status: active
type: reference
verified: 2026-09-13
---

# 桌面构建恢复

项目从 `JoyStudio/LookWechat` 移到 `JoySpace/LookWechat` 后，首次桌面检查失败。本文只记录本轮实际执行结果；历史媒体验收见 [媒体播放](MEDIA_PLAYBACK_20260913.md)。

## 问题与修复

1. Tauri 的 Cargo 构建输出仍保存旧目录中的权限文件绝对路径。已清理 Tauri、dialog/fs/opener 插件和桌面宿主的构建缓存，重新生成权限文件后 `cargo check -p lookwechat-desktop` 通过。应用数据库、媒体缓存和微信来源不在清理范围内。
2. 启动脚本复制 Windows 的 `Path` 后，查找 Rust 时另建 `PATH`，丢失了原有工具与系统路径。完整构建因此在 `beforeBuildCommand` 报 npm 不存在。现在先统一环境变量大小写，保留原路径，再补入当前 Node 和 Rust 工具目录。
3. 新增 `npm run desktop:check` 与 `npm run desktop:repair`，共用现有工具链和 sidecar 准备逻辑。repair 先通过 Cargo metadata 确认目标为项目内 `target`，再清理上述包并检查桌面编译；自定义构建目录会直接拒绝。
4. 路线图已移除“真正连接微信尚待接入”等过时描述，将已交付基线、读取缺口和原生验收分开。

## 本轮验证

- 类型检查、19 项前端单元测试、56 项采集器测试、17 项 Rust 核心测试通过。
- `desktop:repair` 和 `desktop:check` 实际运行通过；自定义 target 的拒绝分支通过，未创建或清理该目录。
- 重建后的打包采集器读取人工 `fixtures/demo.json`，返回 6 条规范化记录，stderr 为空。
- 初轮 release 优化构建成功，原生窗口已启动并显示资料库；安装包生成遇到可执行文件占用而失败。随后用户按 Esc 停止原生窗口操作，未完成交互验收。后续独立目录构建及新版回归见 [连续浏览验收](CONTINUOUS_FEED_20260914.md)。

当前目录没有 `.git`，无法核对提交历史；本轮不创建仓库或提交代码。
