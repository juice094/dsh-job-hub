# Contributing

欢迎 issue 与 pull request。提交前请先确认变更符合本项目的三条底线：

1. **不自动发送/投递/保存**：任何新增自动化都必须停在最终动作之前；`DRY_RUN` 默认必须保持开启，Agent 不得获得批准、切 LIVE、恢复急停的能力。
2. **不读取凭证**：不得读取 Cookie、密码、验证码、`.credentials.yaml`、SSH 私钥等；不得代触发登录或绕过验证码/限流。
3. **可验证**：核心逻辑要有单元测试；改动不得引入个人绝对路径、真实账号信息或未经许可的第三方代码。

## 开发环境

- Node.js `>= 24`（使用内置 `node:test` 与 `node:sqlite`）。
- DeepSeek Harness `>= 0.4.0-rc.1 < 0.5.0` 用于运行时验证。

```bash
npm install          # 安装 esbuild 等开发依赖
npm test             # 全部单元测试 + client.js 构建一致性检查
node scripts/build-client.mjs   # 修改 src/client/ 后重新生成 client.js
```

## 代码约定

- 前端源码在 `src/client/`（React/JSX），由 esbuild 打包为单文件 `client.js`；`client.js` 是构建产物，**不要手改**。
- 界面与提示文案主要使用中文，代码、日志键与注释可使用英文。
- 不新增未使用的抽象或依赖；资源（数据库、文件句柄、子进程）需确定性关闭，浏览器视图使用 `ctx.effect` 注册清理。
- 不把非商业/专有许可项目的代码复制进本仓库；平台接口事实的整理见 [`docs/platform-chains.md`](./docs/platform-chains.md)。
- 新增或修改配置时同步更新 `cordis.patch.yml` 的注释与 README；覆盖已有 patch 行需整体保留 `config` 原字段。

## Pull request 检查清单

- [ ] `npm test` 通过（含 `scripts/build-client.mjs --check`）。
- [ ] 涉及界面的改动已附截图或明确说明未做视觉验证。
- [ ] 没有引入凭证、个人路径或真实简历/岗位数据。
- [ ] 没有削弱「默认 DRY_RUN / 仅用户审批 / 不自动发送 / 不读凭证」约束。
- [ ] 更新了相关文档或 `CHANGELOG.md`。
