<div align="center">
  <img src="./icon.svg" width="88" height="88" alt="DSH Job Hub" />
  <h1>DSH Job Hub</h1>
  <p><strong>本地优先、人在回路（HITL）的求职聚合与半自动投递协作工作台</strong><br/>A local-first, human-in-the-loop job hub bundle for DeepSeek Harness</p>

[![License: MIT](https://img.shields.io/badge/license-MIT-4f8a78?style=flat-square)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.1%20%7C%200.4.x-5b7c99?style=flat-square)](https://github.com/juice094/dsh-job-hub)
[![Node](https://img.shields.io/badge/node-%3E%3D24-5b7c99?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![CI](https://github.com/juice094/dsh-job-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/juice094/dsh-job-hub/actions/workflows/ci.yml)

</div>

> **English in one paragraph** — DSH Job Hub is a DeepSeek Harness plugin bundle that aggregates job postings into a local SQLite database, ranks and compares them (optional local Ollama embeddings), and assists with resume templates and recruiter inbox sync. Every outbound action is gated by explicit user approval; execution defaults to `DRY_RUN` and always stops before send/save. No cookies, passwords or telemetry are collected.

## 为什么是 Job Hub

求职信息散落在多个平台、聊天窗口和本地文件里，真正耗时的是**去重、筛选、对比、跟进**，而不是点击「投递」。DSH Job Hub 把这些环节收敛进一个本地优先、可审计、随时可接管的工作台：

- **一库管理**：SQLite 持久化岗位、任务、审批、沟通时间线与审计日志，自动三级去重（平台 ID → 规范化 URL → 内容哈希）。
- **七视图工作台**：岗位工作台、本地推荐、私信聚合、简历仓库、简历与模板、比较排名、审批、监控与设置（沿用 DSH 代码评审式主从布局）。
- **本地匹配与排名**：技术/经验/学历分级匹配，五维加权排名（技术 35% / 薪资 25% / 城市性价比 20% / HC 10% / 截止时效 10%，权重可调），城市消费指数与月结余估算。
- **本地向量推荐**：可选接入回环 Ollama 生成岗位/简历向量，做兴趣推荐与「以岗搜岗」；离线不影响任何基础功能。
- **只读采集**：RSS/Atom、网页 JSON-LD 抓取，以及 51job / 智联 / 猎聘 / 应届生 / Boss 的页面上下文监控；带限速、风控冷却、入库兜底过滤与审计。
- **人在回路**：Agent 只能查询、采集、导入、起草、在已批准时执行和急停；**批准、切 LIVE、恢复、重置熔断只能由用户在面板操作**。
- **停在发送前**：默认 `DRY_RUN`；即使切到 LIVE，也只做受控的辅助填入/话术准备并截图存证，最终「发送/保存/投递」永远留给用户本人。

## 工作流

```mermaid
flowchart LR
  A[只读采集 / 手动导入] --> B[(本地 SQLite 岗位库)]
  B --> C[匹配 · 排名 · 本地推荐]
  C --> D{用户审批}
  D -- 拒绝 --> B
  D -- 批准 + DRY_RUN --> E[模拟执行与审计]
  D -- 批准 + LIVE --> F[辅助填入 / 话术，停在发送前]
  G[DSH 原生 CUA 只读通道] --> H[私信聚合 / 简历仓库 / 模板]
  H --> B
```

## 安装

**环境要求**：DeepSeek Harness `>= 0.4.0-rc.1 < 0.5.0`、Node.js `>= 24`。国内平台 CDP 监控、CUA 私信/简历辅助与 CUA 执行器以 Windows + Edge 为目标环境；存储、解析与匹配逻辑是跨平台的。

### 方式一：从 npm 安装（v0.2.2 认证发布后可用）

```bash
dsh plugin --profile web add dsh-job-hub@latest
```

DSH 会从 npm 安装该包、加入 profile 的 `dsh.profile.bundles` 并安装运行时依赖；升级时再执行一次同一条命令。当前如需立即使用，请选下方 GitHub Release 下载包。

### 方式二：下载发布包（离线 / 镜像不可用）

1. 在本仓库 [Releases](https://github.com/juice094/dsh-job-hub/releases) 下载最新的 `dsh-job-hub-<version>.tgz`（可选同时下载 `SHA256SUMS.txt` 校验）。
2. 在终端安装到 DSH profile（以 `web` 为例，把路径换成本机下载位置）：

   ```bash
   dsh plugin --profile web add /path/to/dsh-job-hub-0.2.2.tgz
   ```

   DSH 会将该包加入 profile 的 `dsh.profile.bundles` 并安装运行时依赖；升级时下载新包后执行同一条命令即可。
3. 重启 `dsh web` 或刷新页面，左侧栏出现「求职」入口；默认配置一次插入 4 个组件行。

### 方式三：源码目录（开发）

1. 获取源码：

   ```bash
   git clone https://github.com/juice094/dsh-job-hub.git
   ```

2. 在 DSH Web 面板打开 **插件 → 添加插件**，选择本仓库目录（或由助手调用 `plugin_manager install_bundle`，`target` 传该目录的绝对路径）。本仓库根目录即 DSH bundle 包，`package.json` 的 `dsh.bundle.patch` 会一次插入 4 个组件。
3. 确认配置并刷新页面后，左侧栏出现「求职」入口。修改 Host 侧源码后可通过对应行 `disable → enable` 或重启 `dsh web` 重载；仅修改前端后运行构建脚本并刷新页面即可（Client HMR 可用时自动生效）。

> 本包已做好 npm 发布准备（包名 `dsh-job-hub`，v0.2.2 待 npm 认证后发布）；当前可通过 GitHub Releases 的 `.tgz` 与 `SHA256SUMS.txt` 安装。构建前端时再执行 `npm install` 获取 `esbuild`。

## 组件架构

一个 bundle 插入 4 行：

| 行 id | 模块 | 职责 |
|---|---|---|
| `job-hub-store` | `dsh-job-hub/store` | `node:sqlite` 存储：岗位去重与刷新、任务状态机 CAS、仅 `user` 可审批、脱敏审计、kv 安全态 |
| `job-hub-collector` | `dsh-job-hub/collector` | 只读 RSS/Atom、网页 JSON-LD，浏览器平台监控（默认 CDP 隔离 Edge），带限速、冷却与风控熔断 |
| `job-hub-executor` | `dsh-job-hub/executor` | 串行低频半自动执行器：全局 `DRY_RUN`、仅执行用户已批准任务、日配额、连续失败熔断、急停 |
| `job-hub` | `dsh-job-hub` | 主行：同源守卫 HTTP API（默认 `/api/dsh-job-hub`）、6 个 Agent 工具、左侧栏「求职」面板 |

```mermaid
flowchart TB
  UI[求职面板] --> API[同源守卫 HTTP API]
  AG[Agent 6 工具] --> API
  API --> ST[(store · SQLite)]
  API --> CO[collector · 只读采集]
  API --> EX[executor · 半自动执行]
  CO --> ST
  EX --> ST
```

数据库默认在 `~/.dsh/storages/job-hub/jobs.db`（可用 `job-hub-store` 行 `config.dbPath` 或环境变量 `DSH_JOB_HUB_DB` 覆盖）；截图默认在 `~/.dsh/storages/job-hub/screenshots/`。

## 快速上手（完全离线）

1. 打开左侧栏 **求职** 图标，选择岗位工作台。
2. 右上角 **＋** → **填入示例** → **解析并保存**；也可以粘贴整段招聘文本（`## 岗位名` 分段自动提取薪资、城市、HC、截止日期与技术栈）或导入 JSON。
3. 在「监控与设置 → 筛选打分偏好」或「简历中心」填好自我介绍、目标关键词、技能与个人优势，保存后自动重算匹配与排名。
4. 选中岗位 → **加入审批队列** → 切到 **审批** → **批准并执行**。默认 `DRY_RUN` 只做状态机与模拟步骤演练，并写入审计记录。
5. 需要真实浏览器辅助时，由用户本人在「监控与设置 → 安全与执行模式」显式切换 LIVE（二次确认），并在浏览器中确认最终发送/保存。

### 只读采集

- **RSS / 网页源**：在「监控与设置 → RSS / 网页源」添加地址，手动触发采集；支持 `titleInclude` 正则、`fieldMap` / `itemsKey` 映射。
- **平台监控**：默认 `monitorTransport: 'cdp'`，插件自动拉起独立 `user-data-dir` 的隔离 Edge（仅回环 `127.0.0.1:9333` 调试端口），在页面上下文调用站点自身的搜索接口 / SSR / DOM；默认 1 页（硬上限 2 页），同监控最小间隔 10 分钟，风控自动冷却（L2 30 分钟 / L3 2 小时）。
- **登录与验证码**：仅在独立监控浏览器窗口内由用户本人手动完成；Boss 等需要登录的平台首次请先人工登录该隔离 profile。插件绝不代触发登录、注册或验证码，也会在检测到风控墙时立即停止。
- **复用网站原生筛选**：51job / 智联 / 猎聘的学历、经验、实习、发布时间等官方参数与本地兜底正则结合，避免「先全量抓再筛」带来的多余请求。

### 私信聚合、简历仓库与模板

- 私信/账号状态同步与在线简历填入基于 **DSH 原生 Computer Use（CUA）**：只读或只在用户可见的隔离窗口内填入，遇到登录墙、滑块或安全验证立即停止；不读取 Cookie/密码，不点击会话行，不发送消息。
- 简历仓库只读浏览本地定稿仓，并限制写入 `agent/drafts/`、`platforms/` 下的 Markdown/JSON，带 SHA-256 乐观并发校验与原子替换；插件自身从不执行 `git commit` / `git push`。
- 平台模板支持 Boss / 51job / 智联 / 猎聘，导出后可在模板编辑器中无损回导。

## 配置

默认配置见 [`cordis.patch.yml`](./cordis.patch.yml)，常用项：

| 位置 | 键 | 说明 |
|---|---|---|
| 主行 `job-hub` | `resumeRepoRoot` | 简历定稿仓路径，默认 `~/dev/juice094/resume`，可指向含 `handwritten/` 的仓库根或 `resume` 目录 |
| 主行 `job-hub` | `profile` | 自我介绍、关键词、城市、薪资下限、排除词等筛选偏好 |
| `job-hub-collector` | `monitorTransport` / `cdpPort` / `cdpProfileDir` | 平台监控通道与隔离 Edge 配置 |
| `job-hub-collector` | `sources` / `monitors` | RSS/网页源与平台监控定义 |
| `job-hub-executor` | `dryRun` / `transport` / `dailyLimit` | 默认 `dryRun: true`；`transport: 'cua'`；日配额默认 10 |
| `job-hub-store` | `dbPath` | 默认 `~/.dsh/storages/job-hub/jobs.db` |

> 覆盖已有 patch 行时，DSH 会用新的 `config` **整体替换**原值；请保留仍需的字段。

## Agent 工具（6 个）

`job_query`（只读查询）· `job_collect`（只读采集，不能绕过限速）· `job_import`（导入）· `job_enqueue`（创建/登记草稿任务）· `job_execute`（仅执行用户已批准任务）· `job_stop`（急停）。

**权限边界是硬约束**：Agent 不能批准、拒绝、切换 LIVE、恢复急停、解除风控冷却或重置熔断；这些操作只存在于用户面板的同源 HTTP API。

## 隐私、安全与合规

- **数据不出本机**：岗位、任务、沟通与审计数据保存在本地 SQLite；本地 AI 与向量嵌入强制回环 Ollama 地址。仓库不包含任何账号凭证、Cookie 或简历数据。
- **默认安全**：`DRY_RUN` 默认开启；审批仅限用户；LIVE 需二次确认；任务采用 CAS 防重复执行；急停立即中止在途请求。
- **守法与克制**：请遵守目标网站的服务条款与 robots 约定，保持低频、仅个人求职用途，不要用于批量采集、营销骚扰或绕过风控。风控/验证码由用户本人处理。
- **外部许可**：平台接口事实的净室整理与许可证边界见 [`docs/platform-chains.md`](./docs/platform-chains.md)。

安全问题请按 [`SECURITY.md`](./SECURITY.md) 私下报告，不要公开提交包含利用细节的 issue。

## 开发

```bash
npm install                              # 安装 esbuild 等开发依赖
npm test                                 # node --test test/*.test.mjs + client.js 构建一致性检查
node scripts/build-client.mjs            # 从 src/client/ 重新生成 client.js
node scripts/build-client.mjs --check    # 仅检查 client.js 是否为最新构建
```

- 前端源码在 `src/client/`，构建产物 `client.js` **不要手改**；Host 代码在 `index.js`、`lib/`、`store/`、`collector/`、`executor/`。
- 包内 `node_modules/@deepseek-ai/{schemastery,dsh-tools}` 在作者的开发机上通过 Junction 指向 DSH 运行时；在干净环境中 `npm install` 会按 `package.json` 安装同版本依赖。
- CI 在 Node 24 上执行完整测试与构建一致性检查，见 [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)。
- 贡献前请阅读 [`CONTRIBUTING.md`](./CONTRIBUTING.md)，尤其是「不得自动发送/投递」「不得读取凭证」「核心逻辑需测试」三条底线。

## 文档

| 文档 | 内容 |
|---|---|
| [`docs/DETAIL.md`](./docs/DETAIL.md) | DSH 插件详情页概览：组件、权限模型 |
| [`docs/platform-chains.md`](./docs/platform-chains.md) | 平台接口事实、字段映射与许可证边界 |
| [`CHANGELOG.md`](./CHANGELOG.md) | 版本变更记录 |
| [`SECURITY.md`](./SECURITY.md) | 安全模型与漏洞报告方式 |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | 开发环境、测试与贡献规范 |

## 已知限制

- Boss 列表薪资使用动态混淆字体，部分字符可能缺失；薪资硬筛仅作参考。
- 智联/猎聘的列表字段可能随站点改版变化，首次使用请核对实际采集结果；猎聘列表可能不提供完整 JD。
- 详情页补全受平台风控限制：单批最多 5 条、串行且间隔 ≥ 5.5 秒，遇验证墙整批停止。
- 本项目不保证任何第三方站点的持续可用性；请勿绕过验证码或访问频率限制。

## License

[MIT](./LICENSE) © 2026 juice094
