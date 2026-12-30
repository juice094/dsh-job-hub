# 求职聚合助手（DSH Job Hub）

本地优先、人在回路（HITL）的求职聚合与半自动协作 bundle：一个包、四个组件。

## 组件

1. **求职库与审计存储（`dsh-job-hub/store`）**：Node 内置 `node:sqlite`，岗位三级去重、任务状态机与 CAS、仅 `user` 可审批的硬约束、脱敏审计日志、急停与安全态持久化。
2. **只读采集器（`dsh-job-hub/collector`）**：RSS/Atom 与网页 JSON-LD 只读采集；平台监控默认通过原生 CDP 在隔离 Edge profile 内复用站点自身搜索接口 / SSR / DOM（Boss / 51job / 智联 / 猎聘 / 应届生），带最小间隔、页数上限与风控冷却。
3. **半自动执行器（`dsh-job-hub/executor`）**：默认 `DRY_RUN=true`；LIVE 下也只执行用户已批准的任务，停在发送/保存前并截图存证；串行队列、随机延时、日配额、连续失败与风控熔断、急停。
4. **主行（`dsh-job-hub`）**：同源守卫 HTTP API、6 个 Agent 工具（`job_query` / `job_collect` / `job_import` / `job_enqueue` / `job_execute` / `job_stop`），以及左侧栏的「求职」七视图面板。

## 权限模型

- **Agent 工具**：可查询、只读采集（不能绕过限速）、导入、登记草稿、在已批准时触发执行、急停；**不能批准、不能切 LIVE、不能恢复、不能解除冷却、不能点发送**。
- **用户面板**：批准/拒绝、切换 LIVE（二次确认）、恢复急停、重置熔断、解除平台冷却。

## 数据与隐私

- 数据默认落在 `~/.dsh/storages/job-hub/`，不读取 Cookie/密码，不触发登录或验证码。
- 可选本地 AI 采用回环 Ollama；离线不影响基础功能。
- 完整说明、安装方式和限制见仓库根目录 README。
