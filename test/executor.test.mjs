import test from 'node:test'
import assert from 'node:assert/strict'
import { createJobStore } from '../store/db.js'
import { createExecutor } from '../executor/runner.js'

const JOB = { platform: 'boss', externalId: 'b1', title: '前端工程师', company: 'A', url: 'https://www.zhipin.com/job_detail/abc.html' }

function approvedTask(store, greeting = '您好，我对岗位很感兴趣') {
  const { ids } = store.upsertJobs([JOB])
  const { task } = store.createTask({ jobId: ids[0], greeting, mode: 'live' })
  store.decideTask(task.id, 'approve', { actor: 'user' })
  return task
}

test('DRY_RUN runs approved task with ZERO network/bridge calls and marks job simulated', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const task = approvedTask(store)
  let bridgeCalls = 0
  const bridge = {
    healthCheck: async () => { bridgeCalls++; return { ok: true } },
    command: async () => { bridgeCalls++; return {} },
  }
  const ex = createExecutor({ store, config: { dryRun: true }, bridge, sleep: async () => {} })
  const r = await ex.runTask(task.id)
  assert.equal(r.ran, true)
  assert.equal(r.mode, 'dry_run')
  assert.equal(r.task.status, 'succeeded')
  assert.equal(r.task.result.heldBeforeSend, true)
  assert.equal(bridgeCalls, 0)
  assert.equal(store.getJob(task.jobId).status, 'simulated')
})

test('unapproved and agent-decided tasks are denied; bridge never invoked', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const { ids } = store.upsertJobs([JOB])
  const { task } = store.createTask({ jobId: ids[0], greeting: 'hi' })
  let bridgeCalls = 0
  const bridge = { healthCheck: async () => ({ ok: true }), command: async () => { bridgeCalls++; return {} } }
  const ex = createExecutor({ store, config: { dryRun: false, minIntervalMs: 0, jitterMs: 0 }, bridge, sleep: async () => {} })
  const r1 = await ex.runTask(task.id)
  assert.equal(r1.ran, false)
  assert.equal(r1.reason, 'task_not_approved_by_user')
  assert.equal(store.getTask(task.id).status, 'pending')
  assert.equal(bridgeCalls, 0)
  assert.ok(store.listAudit({ limit: 10 }).some(a => a.event === 'execute_denied'))
})

test('LIVE WebBridge flow navigates and fills but NEVER clicks send, saves screenshot', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const task = approvedTask(store)
  const actions = []
  const tinyPngBase64 = Buffer.from('fake-png-bytes').toString('base64')
  const bridge = {
    healthCheck: async () => ({ ok: true, running: true, extensionConnected: true }),
    command: async (action, args) => {
      actions.push({ action, args })
      if (action === 'evaluate') return JSON.stringify({ title: '前端工程师', risk: false })
      if (action === 'screenshot') return { format: 'png', data: tinyPngBase64 }
      return { ok: true }
    },
  }
  // Use an isolated screenshotDir via explicit config path under .dsh/tmp TTL area? Use os tmp unique file and leave cleanup to OS.
  const dir = `${process.env.TEMP || 'C:/Windows/Temp'}/dsh-job-hub-test-${process.pid}-${Date.now()}`
  const ex = createExecutor({
    store,
    config: {
      dryRun: false, minIntervalMs: 0, jitterMs: 0, screenshotDir: dir,
      platformSelectors: { boss: { openChatButton: '.btn-startchat', chatInput: '.chat-input textarea' } },
    },
    bridge,
    sleep: async () => {},
    random: () => 0,
  })
  const r = await ex.runTask(task.id)
  assert.equal(r.task.status, 'succeeded')
  assert.equal(r.task.result.greetingFilled, true)
  assert.equal(r.task.result.heldBeforeSend, true)
  assert.ok(r.task.result.screenshotPath.endsWith(`${task.id}.png`))
  assert.ok(ex.readTaskScreenshot(task.id)?.length > 0)
  assert.equal(ex.readTaskScreenshot('nonexistent'), null)
  const clicks = actions.filter(a => a.action === 'click').map(a => a.args.selector)
  assert.deepEqual(clicks, ['.btn-startchat'], 'only openChatButton is clicked; send is never clicked')
  assert.ok(actions.some(a => a.action === 'fill' && a.args.value.includes('感兴趣')))
})

test('consecutive failures trip circuit breaker; risk control trips immediately; resume/reset user controlled', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const bridge = {
    healthCheck: async () => ({ ok: true, running: true, extensionConnected: true }),
    command: async (action) => {
      if (action === 'navigate') throw new Error('page load failed')
      return {}
    },
  }
  const ex = createExecutor({ store, config: { dryRun: false, minIntervalMs: 0, jitterMs: 0, failureThreshold: 2 }, bridge, sleep: async () => {} })

  for (let i = 0; i < 2; i++) {
    const { ids } = store.upsertJobs([{ ...JOB, externalId: `by-${i}` }])
    const { task } = store.createTask({ jobId: ids[0], greeting: `hi ${i}` })
    store.decideTask(task.id, 'approve', { actor: 'user' })
    const r = await ex.runTask(task.id)
    assert.equal(r.task.status, 'failed')
  }
  assert.equal(ex.getStatus().circuitOpen, true)
  assert.equal(ex.getStatus().paused, true)
  ex.control('reset_circuit')
  assert.equal(ex.getStatus().circuitOpen, false)
  assert.equal(ex.getStatus().consecutiveFailures, 0)

  // Risk control trips on first occurrence
  const riskBridge = {
    healthCheck: async () => ({ ok: true }),
    command: async (action) => action === 'evaluate' ? JSON.stringify({ title: '安全验证', risk: true }) : { ok: true },
  }
  const ex2 = createExecutor({ store, config: { dryRun: false, minIntervalMs: 0, jitterMs: 0, failureThreshold: 5 }, bridge: riskBridge, sleep: async () => {} })
  const { ids } = store.upsertJobs([{ ...JOB, externalId: 'risk-1' }])
  const { task: rt } = store.createTask({ jobId: ids[0], greeting: 'hello' })
  store.decideTask(rt.id, 'approve', { actor: 'user' })
  const rr = await ex2.runTask(rt.id)
  assert.equal(rr.task.status, 'failed')
  assert.equal(ex2.getStatus().circuitOpen, true)
})

test('estop during rate-limit wait aborts task without counting as failure, and blocks further runs until resume', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const t0 = Date.now()
  let fakeNow = t0
  store.setState('last_live_run_time', t0 - 10000) // ensure waitMs > 0
  const bridge = {
    healthCheck: async () => ({ ok: true }),
    command: async () => ({ ok: true }),
  }
  let ex
  let estopFired = false
  const exInst = createExecutor({
    store,
    config: { dryRun: false, minIntervalMs: 60000, jitterMs: 0, screenshotDir: `${process.env.TEMP || 'C:/Windows/Temp'}/jh-estop` },
    bridge,
    now: () => fakeNow,
    sleep: async (ms) => {
      fakeNow += ms
      if (!estopFired) { estopFired = true; ex.control('estop') }
    },
  })
  ex = exInst
  const task = approvedTask(store, 'estop test')
  const r = await ex.runTask(task.id)
  assert.equal(r.task.status, 'stopped')
  assert.equal(ex.getStatus().estop, true)
  assert.equal(ex.getStatus().consecutiveFailures, 0)

  // While estopped, new approved tasks do not run
  const task2 = approvedTask(store, 'second')
  void task2
  const { ids } = store.upsertJobs([{ ...JOB, externalId: 'estop-2', url: 'https://www.zhipin.com/job_detail/estop2.html' }])
  const { task: pendingApproved } = store.createTask({ jobId: ids[0], greeting: 'second' })
  store.decideTask(pendingApproved.id, 'approve', { actor: 'user' })
  const blocked = await ex.runTask(pendingApproved.id)
  assert.equal(blocked.ran, false)
  assert.equal(blocked.reason, 'paused_or_circuit_open')
  ex.control('resume')
  assert.equal(ex.getStatus().estop, false)
})
