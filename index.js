// dsh-job-hub — main bundle row (Host API + agent tools + Web client mount).

import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createHubApi, createHttpHandler } from './lib/api.js'
import { DEFAULT_RESUME_ROOT } from './lib/resume-repo.js'

export const name = 'job-hub'

const profileSchema = z.object({
  candidateName: z.string().default(''),
  selfIntro: z.string().default(''),
  keywords: z.array(z.string()).default([]),
  cities: z.array(z.string()).default([]),
  salaryMinK: z.number().default(0),
  excludeKeywords: z.array(z.string()).default(['培训', '招生']),
  excludeCompanies: z.array(z.string()).default([]),
})

export const Config = z.object({
  profile: profileSchema.default({}),
  apiBasePath: z.string().default('/api/dsh-job-hub'),
  resumeRepoRoot: z.string().default(DEFAULT_RESUME_ROOT),
})

function asText(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

export function apply(ctx, config = {}) {
  // Compose once the sibling store/collector/executor services and tools registry are ready.
  ctx.inject(['jobHubStore', 'jobHubCollector', 'jobHubExecutor', 'tools'], (hubCtx) => {
    const store = hubCtx.jobHubStore
    const collector = hubCtx.jobHubCollector
    const executor = hubCtx.jobHubExecutor
    const api = createHubApi({
      store,
      collector,
      executor,
      defaultProfile: config.profile ?? {},
      resumeRepoRoot: config.resumeRepoRoot || DEFAULT_RESUME_ROOT,
      cuaStatusProvider: async () => {
        const ca = typeof hubCtx.get === 'function' ? hubCtx.get('cuaAccess') : null
        if (!ca || typeof ca.systemStatus !== 'function') return { serviceMounted: false, note: 'Host cuaAccess 服务未挂载；Agent 会话内 cua_run_code 仍可独立使用' }
        const st = await ca.systemStatus()
        return { serviceMounted: true, systemStatus: st }
      },
    })
    const basePath = config.apiBasePath || '/api/dsh-job-hub'

    // 1. Same-origin guarded HTTP API (user browser session only).
    hubCtx.inject(['webServer', 'connection'], (webCtx) => {
      const handler = createHttpHandler({ api, store, collector, executor, connection: webCtx.connection, basePath })
      webCtx.effect(() => webCtx.webServer.register({ kind: 'prefix', path: basePath, handler }), `dsh-job-hub: ${basePath}`)
    })

    // 2. Agent tools: read/draft/enqueue/stop. Approval and resume are NEVER exposed to tools.
    const register = (def) => hubCtx.effect(() => hubCtx.tools.register(defineTool(def)), `dsh-job-hub: tool ${def.name}`)

    register({
      name: 'job_query',
      description: 'Query the local job aggregation store (read-only): top scored jobs, pending tasks and executor safety state (DRY_RUN, paused, circuit breaker). Returns compact text, never triggers browser actions.',
      parameters: {
        status: { type: 'string', description: 'Optional job status filter, e.g. new, queued, approved, simulated, done.' },
        limit: { type: 'number', description: 'Max jobs to return (1-50, default 15).' },
        cities: { type: 'array', items: { type: 'string' }, description: 'Optional city whitelist substrings, e.g. ["北京","上海","深圳","杭州","广州"].' },
        campusOnly: { type: 'boolean', description: 'If true, apply default campus-friendly experience rule (le_1y). Prefer experienceRule for finer control.' },
        experienceRule: { type: 'string', description: 'Experience filter rule: intern (only internships), fresh (在校/应届), no_exp (无需经验/经验不限), le_1y (intern/fresh/no-exp/<=1y), le_3y (also allows 1-3y). Empty = no filter.' },
        degrees: { type: 'array', items: { type: 'string' }, description: 'Optional required-degree whitelist (e.g. ["本科","大专"]) matched against platform degree tags.' },
        maxPublishDays: { type: 'number', description: 'If >0, only return jobs published within this many days (unknown publish timestamps on non-API sources are kept).' },
        activeHrOnly: { type: 'boolean', description: 'If true, only return jobs with recent HR activity signals (e.g. 刚刚活跃/在线/今日回复/分钟前回复).' },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_a, v) => asText(v.report) },
      async execute(args) {
        const limit = Math.min(50, Math.max(1, Math.trunc(Number(args.limit) || 15)))
        const jobs = store.listJobs({
          status: args.status ? String(args.status) : '',
          limit,
          cities: Array.isArray(args.cities) ? args.cities.map(String) : [],
          campusOnly: Boolean(args.campusOnly),
          experienceRule: args.experienceRule ? String(args.experienceRule) : '',
          degrees: Array.isArray(args.degrees) ? args.degrees.map(String) : [],
          maxPublishDays: Number(args.maxPublishDays) > 0 ? Number(args.maxPublishDays) : 0,
          activeHrOnly: Boolean(args.activeHrOnly),
        })
        const ex = executor.getStatus()
        const lines = [
          `DRY_RUN=${ex.dryRun} paused=${ex.paused} circuitOpen=${ex.circuitOpen} tasksPending=${store.stats().tasksByStatus.pending ?? 0}`,
          ...jobs.map(j => `[${j.id}] score=${j.score} status=${j.status} ${j.company || '-'} | ${j.title} | ${j.city || '-'} | ${j.salary || '-'} | 发布=${j.publishTime ? j.publishTime.slice(5, 16) : '-'} | HR=${j.hrActive || '-'}`),
        ]
        if (typeof store.inboxSummary === 'function') {
          const ib = store.inboxSummary()
          lines.push(`inboxThreads=${ib.totalThreads} inboxUnread=${ib.unreadTotal} onlineAccounts=${ib.onlineAccounts}/${ib.totalAccounts}`)
        }
        if (jobs.length === 0) lines.push('(无匹配岗位；可用 job_collect 采集或 job_import 导入)')
        return { report: lines.join('\n') }
      },
    })

    register({
      name: 'job_collect',
      description: 'Run read-only collectors: RSS/HTML source (sourceId), browser platform monitor (monitorId), or all enabled RSS/HTML sources (omit both). Always respects per-source rate limits and platform risk cooldowns (agent cannot force-bypass). Never triggers chat/apply on any site.',
      parameters: {
        sourceId: { type: 'string', description: 'Optional RSS/HTML source id.' },
        monitorId: { type: 'string', description: 'Optional browser platform monitor id (requires WebBridge extension connected).' },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_a, v) => asText(v.report) },
      async execute(args) {
        if (args.monitorId && typeof collector.runMonitor === 'function') {
          return { report: JSON.stringify(await collector.runMonitor(String(args.monitorId), { force: false }), null, 2) }
        }
        const result = args.sourceId
          ? await collector.collectSource(String(args.sourceId), { force: false })
          : await collector.collectAll({ force: false })
        return { report: JSON.stringify(result, null, 2) }
      },
    })

    register({
      name: 'job_import',
      description: 'Import job postings from filePath (compact JSON array under ~/.dsh/tmp with job-hub- prefix), OR rawText ("## 岗位名" blocks), OR itemsJson. Also imports CUA inbox sync packages (job-hub-inbox-*.json, or kind="inbox" with {accounts,threads}) with account/thread dedup. Read-only ingestion.',
      parameters: {
        filePath: { type: 'string', description: 'Path to a job-hub-*.json file under ~/.dsh/tmp (whitelist checked, <=2MB); job-hub-inbox-*.json packages auto-detect as inbox.' },
        itemsJson: { type: 'string', description: 'JSON array of job objects, or inbox {accounts,threads} object when kind="inbox".' },
        rawText: { type: 'string', description: 'Raw recruitment text with blocks separated by "## 岗位名" (optional).' },
        platform: { type: 'string', description: 'Default platform tag (e.g. 51job, paste, boss).' },
        kind: { type: 'string', description: 'Optional "jobs" (default) or "inbox" for account/private-message sync payloads.' },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_a, v) => asText(v.report) },
      async execute(args) {
        const tag = args.platform ? String(args.platform) : 'paste'
        if (args.filePath) {
          const { resolve, sep, basename } = await import('node:path')
          const { statSync, readFileSync } = await import('node:fs')
          const tmpRoot = resolve(process.env.USERPROFILE || process.env.HOME || '', '.dsh', 'tmp')
          const abs = resolve(String(args.filePath))
          if (!abs.startsWith(tmpRoot + sep) || !basename(abs).startsWith('job-hub-') || !abs.endsWith('.json')) {
            throw new Error('filePath 仅允许 ~/.dsh/tmp/job-hub-*.json 文件（白名单防任意文件读取）')
          }
          const st = statSync(abs)
          if (!st.isFile() || st.size > 2 * 1024 * 1024) throw new Error('filePath 文件不存在或超过 2MB')
          const parsedJson = JSON.parse(readFileSync(abs, 'utf8'))
          const isInbox = args.kind === 'inbox' || (!Array.isArray(parsedJson) && parsedJson && typeof parsedJson === 'object' && (parsedJson.kind === 'job-hub-inbox' || Array.isArray(parsedJson.threads) || Array.isArray(parsedJson.accounts)))
          if (isInbox) {
            const payload = Array.isArray(parsedJson) ? { threads: parsedJson } : parsedJson
            const r = store.upsertInbox(payload, { source: 'job_import', actor: 'agent' })
            return { report: JSON.stringify({ sourceFile: basename(abs), kind: 'inbox', accountsUpserted: r.accountsUpserted, threadsCreated: r.threadsCreated, threadsUpdated: r.threadsUpdated, messagesInserted: r.messagesInserted, autoLinked: r.autoLinked }) }
          }
          const items = parsedJson
          if (!Array.isArray(items)) throw new Error('filePath 内容必须是 JSON 数组')
          const r = collector.importItems(items.slice(0, 200).map(it => ({ ...it, platform: it.platform || tag })), { platform: tag })
          return { report: JSON.stringify({ sourceFile: basename(abs), parsed: items.length, inserted: r.inserted, updated: r.updated, duplicates: r.duplicates, invalid: r.invalid }) }
        }
        if (args.rawText && String(args.rawText).trim()) {
          const { parsePasteText } = await import('./lib/text-parse.js')
          const items = parsePasteText(String(args.rawText).slice(0, 200000), { platform: tag })
          const r = collector.importItems(items, { platform: tag })
          return { report: JSON.stringify({ parsed: items.length, inserted: r.inserted, updated: r.updated, duplicates: r.duplicates, invalid: r.invalid }) }
        }
        let items
        try { items = JSON.parse(String(args.itemsJson || '[]')) } catch { throw new Error('itemsJson must be valid JSON (or pass rawText)') }
        if (args.kind === 'inbox' || (!Array.isArray(items) && items && typeof items === 'object' && (Array.isArray(items.threads) || Array.isArray(items.accounts)))) {
          const payload = Array.isArray(items) ? { threads: items } : items
          const r = store.upsertInbox(payload, { source: 'job_import', actor: 'agent' })
          return { report: JSON.stringify({ kind: 'inbox', accountsUpserted: r.accountsUpserted, threadsCreated: r.threadsCreated, threadsUpdated: r.threadsUpdated, messagesInserted: r.messagesInserted, autoLinked: r.autoLinked }) }
        }
        if (!Array.isArray(items)) throw new Error('itemsJson must be a JSON array')
        const r = collector.importItems(items.slice(0, 200), { platform: args.platform ? String(args.platform) : '' })
        return { report: JSON.stringify({ inserted: r.inserted, updated: r.updated, duplicates: r.duplicates, invalid: r.invalid }) }
      },
    })

    register({
      name: 'job_enqueue',
      description: 'Draft or save a greeting message for a job as a PENDING task for human review. Never approves and never sends anything. The user must approve in the Job Hub panel.',
      parameters: {
        jobId: { type: 'string', required: true, description: 'Exact job id returned by job_query.' },
        greeting: { type: 'string', required: true, description: 'Tailored greeting draft (Chinese, polite, <= 500 chars).' },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_a, v) => asText(v.report) },
      async execute(args) {
        const job = store.getJob(String(args.jobId))
        if (!job) throw new Error(`job not found: ${args.jobId}`)
        const mode = executor.getStatus().dryRun ? 'dry_run' : 'live'
        const { task, created } = store.createTask({ jobId: job.id, greeting: String(args.greeting).slice(0, 1000), mode, actor: 'agent' })
        return { report: JSON.stringify({ taskId: task.id, status: task.status, created, note: '待确认任务已入库；必须用户在「求职」面板批准后才会执行。' }) }
      },
    })

    register({
      name: 'job_execute',
      description: 'Run a task ONLY IF the user has already approved it in the panel. Still obeys global DRY_RUN (simulated unless user disabled DRY_RUN), rate limit and circuit breaker. Stops in the browser before any send button.',
      parameters: { taskId: { type: 'string', required: true, description: 'Task id that is already approved by the user.' } },
      output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_a, v) => asText(v.report) },
      async execute(args) {
        const r = await executor.runTask(String(args.taskId))
        return { report: JSON.stringify({ ran: r.ran, reason: r.reason ?? '', mode: r.mode ?? '', status: r.task?.status ?? '' }) }
      },
    })

    register({
      name: 'job_stop',
      description: 'Emergency stop (ESTOP): immediately halt the Job Hub executor and abort in-flight browser commands. Resuming is user-only in the panel.',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_a, v) => asText(v.report) },
      async execute() {
        const st = executor.control('estop', {}, { actor: 'agent' })
        return { report: JSON.stringify({ estop: st.estop, paused: st.paused }) }
      },
    })
  })
}
