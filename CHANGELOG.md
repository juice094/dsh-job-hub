# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.2.2] - 2026-12-30

### Added

- 准备发布到 npm（包名 `dsh-job-hub`，待 npm 认证后发布）；README 增加 `dsh plugin --profile web add dsh-job-hub@latest` 安装说明。
- 包内移除 `private` 标记以便 npm 发布；GitHub Releases 将同步提供 0.2.2 的 `.tgz` 与 `SHA256SUMS.txt`。
- 清理测试夹具中的真实姓名、手机号与个人简历样例，并移除平台模板里硬编码的届别，改为合成测试数据。

## [0.2.1] - 2026-12-30

### Added

- GitHub Release 可下载 `.tgz` 插件包与 `SHA256SUMS.txt` 校验和；README 增加 `dsh plugin --profile web add <tgz>` 安装流程。

### Changed

- 同步平台采集（默认原生 CDP）与执行器（默认 DSH 原生 CUA）的渠道说明；README 保持公开门面结构。

## [0.2.0] - 2026-12-30

首个公开版本。

### Added

- 单 bundle 四组件架构：`store` / `collector` / `executor` / 主行 `job-hub`。
- 七视图求职工作台：岗位工作台、本地推荐、私信聚合、简历仓库、简历与模板、比较排名、审批、监控与设置。
- SQLite 岗位库与三级去重、任务状态机 CAS、仅用户可审批、脱敏审计、急停与熔断状态持久化。
- 国内平台只读监控：原生 CDP 隔离 Edge profile，复用站点自身搜索接口 / SSR / DOM；限速、冷却与页数上限。
- RSS/Atom 与网页 JSON-LD 只读采集；整段招聘文本与 JSON 导入。
- 五维加权排名、技术/经验/学历分级匹配、城市消费指数与月结余对比、Markdown/CSV 导出。
- 可选本地 Ollama 向量嵌入、兴趣推荐与「以岗搜岗」。
- DSH 原生 CUA 只读的账号状态与私信聚合；简历仓库安全浏览与四平台模板库。
- 默认 `DRY_RUN` 的半自动执行器：日配额、失败熔断、风控熔断、审批队列与截图存证。

### Changed

- 平台监控默认通道由 WebBridge 切换为原生 CDP；执行器默认通道为 DSH 原生 Computer Use（CUA）。
- 包内默认简历仓路径改为跨用户目录解析（`~/dev/juice094/resume`，可在 `resumeRepoRoot` 覆盖）。
- CUA 同步指令使用运行时模块 URL，不再依赖作者机器的绝对路径。

### Security

- 浏览器侧只导航白名单域名，遇到登录墙/验证码/风控立即停止；不读取 Cookie/密码。
- 简历仓库写入限制在 `agent/drafts/` 与 `platforms/`，拒绝路径穿越、隐藏文件与符号链接，并使用 SHA-256 CAS。

## [0.1.0] - 2026-12-28

初始内部版本：岗位聚合、比较排名、人工审批与 DRY_RUN 执行闭环。
