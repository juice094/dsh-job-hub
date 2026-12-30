import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createJobStore } from '../store/db.js'
import { createCollector } from '../collector/run.js'
import { createExecutor } from '../executor/runner.js'
import { createHubApi, createHttpHandler } from '../lib/api.js'

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: Buffer.alloc(0),
    writeHead(code, headers = {}) { this.statusCode = code; this.headers = headers },
    end(chunk) { this.body = chunk ? Buffer.from(chunk) : Buffer.alloc(0) },
    json() { return JSON.parse(this.body.toString('utf8')) },
  }
}

function mockReq(method, url, bodyObj) {
  const body = bodyObj === undefined ? '' : JSON.stringify(bodyObj)
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.method = method
  req.url = url
  return req
}

function setup({ rejectStatus } = {}) {
  const store = createJobStore({ dbPath: ':memory:' })
  const collector = createCollector({ store, fetchImpl: async () => { throw new Error('unexpected fetch') }, sleep: async () => {} })
  const bridge = { healthCheck: async () => ({ ok: false }), command: async () => { throw new Error('unexpected bridge') } }
  const executor = createExecutor({ store, config: { dryRun: true }, bridge, sleep: async () => {} })
  const api = createHubApi({ store, collector, executor, defaultProfile: { keywords: ['前端'] } })
  const connection = { requestRejection: () => rejectStatus }
  const handler = createHttpHandler({ api, store, collector, executor, connection })
  return { store, collector, executor, api, handler }
}

test('HTTP route honors connection.requestRejection guard (401/403)', async () => {
  const { handler } = setup({ rejectStatus: 401 })
  const res = mockRes()
  await handler(mockReq('GET', '/api/dsh-job-hub/state'), res)
  assert.equal(res.statusCode, 401)

  const { handler: h403 } = setup({ rejectStatus: 403 })
  const res2 = mockRes()
  await h403(mockReq('POST', '/api/dsh-job-hub/import', { items: [] }), res2)
  assert.equal(res2.statusCode, 403)
})

test('full closed loop via HTTP: import -> dedup -> enqueue -> reject no-run -> approve -> DRY_RUN execute -> audit', async () => {
  const { handler, store } = setup()
  const call = async (m, path, body) => {
    const res = mockRes()
    await handler(mockReq(m, `/api/dsh-job-hub${path}`, body), res)
    return res
  }
  const items = [
    { platform: 'seed', externalId: 's1', title: '前端开发工程师（React）', company: '甲公司', city: '上海', salary: '20-30K', jdText: 'React' },
    { platform: 'seed', externalId: 's2', title: '后端开发工程师（Java）', company: '乙公司', city: '北京', salary: '18-28K', jdText: 'Java' },
    { platform: 'seed', externalId: 's3', title: '测试开发工程师', company: '丙公司', city: '杭州', salary: '18-25K', jdText: 'Python' },
    { platform: 'seed', externalId: 's4', title: '运维工程师', company: '丁公司', city: '深圳', salary: '15-25K', jdText: 'Linux' },
  ]
  assert.equal((await call('POST', '/import', { items })).json().data.inserted, 4)
  assert.equal((await call('POST', '/import', { items })).json().data.duplicates, 4)

  const state = (await call('GET', '/state')).json().data
  const target = state.jobs.find(j => j.title.includes('前端'))
  assert.ok(target)

  const { task } = (await call('POST', '/tasks', { jobId: target.id })).json().data
  assert.equal(task.status, 'pending')
  assert.ok(task.greeting.length > 0)

  // Rejected task cannot run
  await call('POST', '/tasks/decide', { taskId: task.id, decision: 'reject' })
  const rejRun = (await call('POST', '/tasks/run', { taskId: task.id })).json().data
  assert.equal(rejRun.ran, false)
  assert.equal(rejRun.task.status, 'rejected')

  // Fresh task on same job after rejection -> approve -> run in DRY_RUN
  const t2 = (await call('POST', '/tasks', { jobId: target.id })).json().data.task
  assert.notEqual(t2.id, task.id)
  await call('POST', '/tasks/decide', { taskId: t2.id, decision: 'approve' })
  const run = (await call('POST', '/tasks/run', { taskId: t2.id })).json().data
  assert.equal(run.ran, true)
  assert.equal(run.mode, 'dry_run')
  assert.equal(run.task.status, 'succeeded')
  assert.equal(store.getJob(target.id).status, 'simulated')

  // Method and 404 guards
  assert.equal((await call('GET', '/tasks', undefined)).statusCode, 405)
  assert.equal((await call('GET', '/nope')).statusCode, 404)
  assert.equal((await call('GET', `/screenshot?taskId=${t2.id}`)).statusCode, 404)

  // E-stop blocks runs; resume is user action via route
  await call('POST', '/control', { action: 'estop' })
  assert.equal((await call('GET', '/state')).json().data.executor.estop, true)
  await call('POST', '/control', { action: 'resume' })
  assert.equal((await call('GET', '/state')).json().data.executor.estop, false)

  const audit = (await call('GET', '/state')).json().data.audit
  assert.ok(audit.some(a => a.event === 'task_approved'))
  assert.ok(audit.some(a => a.event === 'estop'))
})

test('main plugin apply wires prefix route and 6 tools; agent tools cannot approve', async () => {
  const { apply } = await import('../index.js')
  const { store, collector, executor } = setup()
  const tools = new Map()
  const routes = []
  const effects = []

  const makeCtx = (overrides = {}) => ({
    ...overrides,
    jobHubStore: store,
    jobHubCollector: collector,
    jobHubExecutor: executor,
    tools: { register: (def) => { tools.set(def.name, def); return () => tools.delete(def.name) } },
    webServer: { register: (r) => { routes.push(r); return () => {} } },
    connection: { requestRejection: () => 401 },
    effect: (fn) => { const d = fn(); effects.push(d); return d },
    inject: (deps, cb) => {
      if (deps.includes('webServer')) return cb(makeCtx({ webServer: overrides.webServer, connection: overrides.connection }))
      return cb(makeCtx())
    },
  })

  apply(makeCtx({
    webServer: { register: (r) => { routes.push(r); return () => {} } },
    connection: { requestRejection: () => 401 },
  }))

  assert.deepEqual([...tools.keys()].sort(), ['job_collect', 'job_enqueue', 'job_execute', 'job_import', 'job_query', 'job_stop'])
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, '/api/dsh-job-hub')

  const execTool = (name, args) => tools.get(name).execute(args, {})

  const imp = JSON.parse((await execTool('job_import', { itemsJson: JSON.stringify([{ platform: 'nowcoder', externalId: 't-1', title: '前端开发', company: 'X' }]) })).report)
  assert.equal(imp.inserted, 1)
  const job = store.listJobs()[0]

  const enq = JSON.parse((await execTool('job_enqueue', { jobId: job.id, greeting: '您好，想聊聊前端岗位' })).report)
  assert.equal(enq.status, 'pending')
  const taskId = enq.taskId

  // Agent calling job_execute on its own pending task is denied
  const execRes = JSON.parse((await execTool('job_execute', { taskId })).report)
  assert.equal(execRes.ran, false)
  assert.equal(execRes.reason, 'task_not_approved_by_user')

  // Agent job_stop works and is audited as actor=agent
  const stopRes = JSON.parse((await execTool('job_stop', {})).report)
  assert.equal(stopRes.estop, true)
  assert.ok(store.listAudit({ limit: 10 }).some(a => a.event === 'estop' && a.actor === 'agent'))
})
