# 平台抓包链路事实表（净室整理 · 2026-12-30）

## 调研边界与许可证声明

本文件只记录接口 URL、参数名、返回 JSON 字段名、DOM 挂载钩子与风控信号等**接口事实**，不包含第三方项目的源码实现。本项目代码为独立重写的 JavaScript（MIT）。

- 主要参考仓库（均于 2026-12-30 经 GitHub API 核验真实存在）：
  - `shengjidaguai-china/BossHunter`（约 2,052 stars，pushed 2026-12-30；许可证 **PolyForm Noncommercial 1.0.0**，非商业限制）：参考 `docs/51job-api-collector.md`、`src/bosshunter/collection/platforms/{boss,job51,liepin,zhilian}.py`、`src/bosshunter/executor/sender.py`、`src/bosshunter/data/*cities.json`、`src/bosshunter/browser/runtime/site-patterns/zhipin.com.md`。
  - `loks666/get_jobs`（约 10,390 stars，pushed 2026-12-23；许可证同为 **PolyForm Noncommercial 1.0.0**）：核验存在与覆盖平台（Boss/前程无忧/猎聘/智联），未直接复制其代码。
- 个人非商业求职属于上述许可允许的使用范围，但为避免把非商业条款传染进本 MIT 包，**禁止将上述仓库代码段复制粘贴进 `dsh-job-hub`**。
- 我们刻意**不采用** BossHunter 在 51job 上的「50 页分布式探针 + 热区扩展采样」策略（该策略对账号请求频率累积不利）。本插件每次监控默认只取第 1 页（硬上限 2 页）。

## 1. 前程无忧 51job（接口模式，链路最稳定，单次返回列表 + JD 全文）

- **宿主页 URL**（必须与 API 同源 `we.51job.com`，`www`/`jobs` 子域跨域会被 CORS 拦截）：
  `https://we.51job.com/pc/search?jobArea={cityCode}&keyword={keyword}`
- **页面内只读请求**（`credentials: 'include'`，`Accept: application/json, text/plain, */*`）：
  `GET https://we.51job.com/api/job/search-pc?api_key=51job&timestamp={now}&keyword={kw}&searchType=2&jobArea={area}&pageNum={1}&pageSize=20&sortType=0&source=1&scene=7`
- **响应结构**：`{ status: 1, resultbody: { job: { totalCount: N, items: [...] } } }`
  - `totalCount` 为当前关键词+城市的总岗位数；原生最多 50 页封顶（20 条/页）。
  - item 关键字段：`jobId`（数字或字符串）、`jobName`、`fullCompanyName` / `companyName`、`provideSalaryString`、`jobAreaString`（形如 `上海·浦东新区`，`·` 前为市名）、`jobHref`（详情 URL）、`jobDescribe`（完整 JD）、`degreeString`、`workYearString`。
- **风控分级（fail-closed）**：
  - L0：`status == "1"` 且有 `items` 或 `totalCount == 0` → 正常入库/空结果。
  - L2：`status != "1"`（无硬风控词）或 `status==1` 但 `items` 空而 `totalCount>0` → 停止并冷却 30 分钟，不重试。
  - L3：HTTP != 200、返回非 JSON（HTML 验证墙）、消息含 `验证/滑块/captcha/verify/登录/login/封/ban/风控` → 立即停止并冷却 2 小时。
- **城市码（`jobArea`）**：北京 `010000`、上海 `020000`、广州 `030200`、深圳 `040000`、杭州 `080200`（官方快照共 160 城，完整编码在配置里可直接填编码）。

## 2. 智联招聘（接口模式，字段部分需真机登录态校准）

- **宿主页 URL**：`https://www.zhaopin.com/sou/jl{cityId}/?kw={keyword}`（保证 `zhaopin.com` Cookie 与 Referer 上下文）。
- **页面内请求**：
  `GET https://fe-api.zhaopin.com/c/i/sou?keyword={kw}&cityId={cityId}&start={0基偏移}&count=20`（`credentials: 'include'`）。
- **响应结构**：`{ code: 200, apiCode: 200, data: { results: [...], numTotal: N, numFound: N, taskId: "..." } }`。
- **item 字段映射（多命名兼容）**：
  - id：`number || jobId || positionId`；缺 URL 时回退 `https://www.zhaopin.com/jobdetail/{id}.htm`。
  - title：`jobName || positionName || name`；company：`companyName || company || fullCompanyName`（兼容对象 `.name`）。
  - salary：`salary || salaryStr || jobSalary`；city：`cityName || workCity || city`；jd：`jobDesc || positionDesc || jobDescribe`；url：`positionURL || url`（校验 `zhaopin.com` 域名）。
  - 注意：参考仓库也注明部分字段名是从 `__INITIAL_STATE__` 推断的，首次真机跑时若 company/salary 为空，可在浏览器 DevTools 看 `fe-api.../sou` 实际响应并调整 `platforms.js` 映射（解析器单元测试已就绪）。
- **风控分级**：`code`/`apiCode` != 200 或非 JSON → L2/L3 冷却停止；`results` 空但 `numTotal > 0` → L2 冷却。
- **城市码（`cityId`）**：北京 `530`、上海 `538`、广州 `763`、深圳 `765`、杭州 `653`。

## 3. Boss直聘（DOM 卡片模式 + 详情页 URL 必须带 securityId）

- **为什么不直连搜索 API**：Boss 搜索接口依赖登录 Cookie 与 `__zp_stoken__` 动态令牌，且列表薪资数字使用每次加载会重新映射的 **私有区字体（PUA `U+E000–U+F8FF`）混淆**（`textContent` 拿到的是私有字形码，直接解析数字会错）。成熟开源实践也转向浏览器页面上下文采集。
- **搜索宿主页 URL**：
  `https://www.zhipin.com/web/geek/jobs?query={keyword}&city={cityCode}`（翻页参数 `page`；筛选码示例：`jobType` 全职 1901 / 实习 1902 / 兼职 1903，`degree` 本科 203）。
- **列表卡片 DOM（已验证）**：
  - 卡片容器：`.job-card-wrap`（内层 `.job-card-box`）；加载完成判定：存在 `.job-list-box` 等容器且无 `.job-list-loading`。
  - 标题/链接：`.job-name`（链接 `<a>` 的绝对 `href`，形如 `/job_detail/{encryptJobId}.html?securityId=...&lid=...`）。
  - 薪资：`.job-salary`；公司：`.company-name` / `.job-card-company` / `.boss-name`；地点：`.company-location`；标签：`.tag-list li`。
- **去重与链接保鲜（本插件关键实现）**：
  - `externalId` 取 `encryptJobId`（即 `encryptId.html` 中的 id），因此同一岗位跨关键词、跨搜索会话不会重复入库。
  - `url` 保留完整 `securityId` 与 `lid`（缺 `securityId` 详情页会失败或被拦），且重复命中同一 `encryptJobId` 时**总是刷新为最新一次抓到的 URL**（因为 `securityId` 每次搜索都会变）。
- **详情页与半自动执行链路（已验证选择器）**：
  - 职位名 `h1`（或 `.info-primary .name h1`）、薪资 `.info-primary .salary`、JD 全文 `.job-sec-text`、公司优先 `.sider-company .company-info a`（裸 `.company-name` 容易误匹配，经验证确实如此）。
  - 打开沟通按钮：`a.btn-startchat`（备选 `[ka="job_detail_chat"]`、`.btn-startchat`；**不要点 `.btn-startchat-wrap` 容器外层**，也不要点 `a[redirect-url*="/web/geek/chat"]` 之类跳转链接除非明确预期）。
  - 点击 `a.btn-startchat` 后可能出现两种弹窗：
    1. `.greet-boss-pop` / `.greet-pop`（**预设招呼语确认弹窗**）：点「确定 / 开始沟通 / `[ka="dialog_confirm"]`」会直接把平台默认招呼发出去！**本插件绝不点击该确认按钮**。
    2. `.dialog-wrap.startchat-dialog`（首次沟通弹窗）：内含可编辑 `textarea.input-area`，本插件填入话术后**停在「发送 / 确定」之前**并截图。
  - 已下架岗位文本标记：`职位已关闭` / `职位已下架` / `访问的页面不存在` 等 → 标记任务失败但**不计入风控熔断**（区别于滑块/验证码风险）。
- **城市码（`city`）**：全国 `100010000`、北京 `101010100`、上海 `101020100`、广州 `101280100`、深圳 `101280600`、杭州 `101210100`（官方公开城市接口 `https://www.zhipin.com/wapi/zpCommon/data/cityGroup.json`）。

## 4. 猎聘（DOM 卡片模式，首期只读列表不抓详情）

- **搜索 URL**：`https://www.liepin.com/zhaopin/?key={keyword}&dqs={cityCode}`。
  - **[!!] 关键陷阱**：城市参数必须是 `dqs`；传 `city` 参数会被猎聘忽略，导致返回全国结果。
- **卡片选择器**（猎聘使用 CSS-module 哈希类名，如 `_40108E8PWS`，会变！必须避开哈希类名）：
  - 职位锚点：`a[data-nick="job-detail-job-info"]`（兜底 `div.job-detail-box a[href*="/job/"]`）。
  - id：`data-jobid` 属性，或从 `/job/(\d+).shtml` 提取。
  - 卡片标题 `.ellipsis-1`（`innerText` 可能带前缀「招聘」需去掉）、公司 `div[data-nick='job-detail-company-info'] .ellipsis-1`、城市在卡片 `innerText` 的 `【城市】` 括号中、薪资正则 `\d+-\d+[kK]` 或 `面议`。
- **已知链路变化**：2026-08 起 `www.liepin.com/job/<id>.shtml` 会 302 跳到 `wow.liepin.com`，若浏览器未在该子域登录会显示登录墙——所以首期猎聘只做列表只读采集（标题/公司/城市/薪资/链接入库打分），不自动开详情。
- **城市码（`dqs`）**：北京 `010`、上海 `020`、广州 `050020`、深圳 `050090`、杭州 `070020`（注意广州为 6 位编码，字符串原样使用）。

## 5. WebBridge 调用约束（本机实测/静态查证）

- WebBridge daemon HTTP 端点：`http://127.0.0.1:10086`。
  - 状态：`GET /status` → `{ running, extension_connected, version, ... }`（仅 `running && extension_connected` 都为 true 才继续）。
  - 命令：`POST /command` body `{ action, args, session }` → 返回 `{ ok, data }`（`data.data` 为截图 base64）。本插件执行器与采集器均把 base64 截图在 Host 侧解码写 PNG 文件，避免 base64 灌进模型上下文。
  - `evaluate` 参数为 `{ code }`。本机二进制中未确认 `awaitPromise` 支持，因此所有页面内异步 `fetch` 均使用「写入 `window.__dshJobHubApiOut` 全局变量 + 后续同步轮询 `JSON.stringify(...)`」握手，**不依赖 Promise 等待**。
  - 隔离会话：平台采集用 `dsh-job-hub-collect-<monitorId>` 独立 session，结束后调 `close_session` 只关本会话标签；半自动执行用 `dsh-job-hub` session 保留打开岗位方便用户人工检查与发送。
- 执行器默认 `transport: 'cua'`（DSH 原生 Computer Use），WebBridge 仅历史后备；CUA 原生路径停在发送/保存前并保留人工确认。

## 6. 2026-12-30 真实拉单探测补充（实测事实）

1. **51job 服务端裸 `fetch` 被 WAF 拦**：用 Node `fetch` 带常规浏览器 UA/Referer 直接 GET `we.51job.com/api/job/search-pc` 返回 `HTTP 200` 但 `content-type: text/html`，正文为阿里云 WAF 挑战页（`<textarea id="renderData">` + `aliyun_waf_aa` meta）。因此**只走浏览器页面上下文请求**（默认隔离 CDP Edge），不尝试绕 WAF。
2. **Remotive 官方免 key JSON 可用但固定回最新 10 条**：`https://remotive.com/api/remote-jobs` 实测 200 JSON（`jobs` 字段，item 键：`id/url/title/company_name/category/tags/job_type/publication_date/candidate_required_location/salary/description`）；传 `limit=30` 与 `category=software-development`、`category=artificial-intelligence` 时**实测参数被忽略**，三次均返回同一批最新 10 条（分类 slug 来自官方 `/api/remote-jobs/categories` 真实存在但不生效）。故包默认只配置**单个** `remotive-latest` 源（10 分钟自限频），避免多源重复污染。
3. **其他公开源实测**：RemoteOK `https://remoteok.com/remote-jobs.rss` 返回 **410 Gone**；Arbeitnow `https://www.arbeitnow.com/api/job-board-api` 返回 **403 Cloudflare 挑战页**。均已按「失败一次即停不硬刚」弃用。
4. **跨源 URL 去重实战补丁**：当多个源对同一站点标不同 `platform` 标签时，`platform:externalId` 主键会放进重复项；已补 `upsertJobs` 内 `url` 精确复用已有行逻辑（`WHERE url = ?`），实测生产以新源 ID 重拉 Remotive 返回 `fetched:10, inserted:0, duplicates:10`。
