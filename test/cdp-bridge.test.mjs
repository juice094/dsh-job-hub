import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCdpMonitorBridge } from '../collector/cdp-bridge.js'
import { createBrowserMonitorRunner } from '../collector/browser.js'
import { createJobStore } from '../store/db.js'

function makeFakeCdpEnv() {
  const env = {
    running: false,
    spawnedArgs: null,
    targets: new Map(),
    closedTargets: [],
    seq: 0,
    body51: JSON.stringify({
      status: 1,
      resultbody: {
        job: {
          totalCount: 1,
          items: [{ jobId: 888, jobName: 'AI Agent 开发工程师', fullCompanyName: '智元未来科技有限公司', provideSalaryString: '1.5-2.5万', jobAreaString: '上海·浦东新区', jobHref: 'https://jobs.51job.com/shanghai/888.html', jobDescribe: '负责 Agent 平台运行时与 MCP 工具开发，熟悉 Python。' }],
        },
      },
    }),
  }
  env.fetchImpl = async (url, init = {}) => {
    const u = String(url)
    if (u.endsWith('/json/version')) {
      return env.running
        ? { ok: true, json: async () => ({ Browser: 'FakeEdge/131.0' }) }
        : { ok: false, status: 500 }
    }
    if (u.includes('/json/new')) {
      env.seq += 1
      const id = `t${env.seq}`
      env.targets.set(id, true)
      return { ok: true, json: async () => ({ id, webSocketDebuggerUrl: `ws://127.0.0.1:9333/devtools/page/${id}`, url: 'about:blank' }) }
    }
    return { ok: false, status: 404 }
  }
  env.WebSocketImpl = class FakeWS {
    constructor(url) {
      this.url = url
      this.readyState = 0
      this.listeners = {}
      queueMicrotask(() => { this.readyState = 1; this.emit('open', {}) })
    }
    addEventListener(type, fn, opts) {
      if (!this.listeners[type]) this.listeners[type] = []
      this.listeners[type].push({ fn, once: Boolean(opts?.once) })
    }
    emit(type, ev) {
      const arr = [...(this.listeners[type] || [])]
      for (const h of arr) {
        if (h.once) this.listeners[type] = this.listeners[type].filter(x => x !== h)
        h.fn(ev)
      }
    }
    reply(obj) { queueMicrotask(() => this.emit('message', { data: JSON.stringify(obj) })) }
    send(raw) {
      const { id, method, params } = JSON.parse(raw)
      if (method === 'Page.navigate') {
        this.lastUrl = params.url
        this.reply({ id, result: {} })
        return queueMicrotask(() => this.emit('message', { data: JSON.stringify({ method: 'Page.loadEventFired' }) }))
      }
      if (method === 'Runtime.evaluate') {
        let value = 'null'
        if (params.expression.includes("return 'started'")) value = 'started'
        else if (params.expression.includes('__dshJobHubApiOut')) value = JSON.stringify({ done: true, httpStatus: 200, contentType: 'application/json', body: env.body51 })
        return this.reply({ id, result: { result: { type: 'string', value } } })
      }
      if (method === 'Page.close') {
        const tid = this.url.split('/').pop()
        env.closedTargets.push(tid)
        env.targets.delete(tid)
        this.readyState = 3
        return this.reply({ id, result: {} })
      }
      return this.reply({ id, result: {} })
    }
    close() { this.readyState = 3 }
  }
  return env
}

test('cdp bridge launches isolated loopback-only Edge and runs native monitor end-to-end with JD and URL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jhub-cdp-test-'))
  try {
    const env = makeFakeCdpEnv()
    const bridge = createCdpMonitorBridge({
      port: 9333,
      profileDir: join(dir, 'profile'),
      fetchImpl: env.fetchImpl,
      WebSocketImpl: env.WebSocketImpl,
      sleep: async () => {},
      spawnImpl: (exe, args) => {
        env.spawnedArgs = { exe, args }
        env.running = true
        return { unref() {} }
      },
    })
    const h = await bridge.healthCheck()
    assert.equal(h.ok, true)
    assert.ok(env.spawnedArgs.args.includes('--remote-debugging-address=127.0.0.1'))
    assert.ok(env.spawnedArgs.args.some(a => a.startsWith('--remote-debugging-port=9333')))
    assert.ok(env.spawnedArgs.args.some(a => a.startsWith('--user-data-dir=')))
    assert.ok(!env.spawnedArgs.args.some(a => a.includes('0.0.0.0')))

    const store = createJobStore({ dbPath: ':memory:' })
    try {
      const runner = createBrowserMonitorRunner({
        store, bridge, getProfile: () => ({ keywords: ['Agent'] }), sleep: async () => {}, config: { monitorMinIntervalMs: 60000, pollIntervalMs: 10 },
      })
      runner.saveMonitors([{ id: 'm1', kind: 'job51', keyword: 'AI Agent', city: '全国', cityCode: '000000' }])
      const r = await runner.runMonitor('m1')
      assert.equal(r.ok, true)
      assert.equal(r.inserted, 1)
      const jobs = store.listJobs({ status: 'new' })
      assert.equal(jobs.length, 1)
      assert.equal(jobs[0].url, 'https://jobs.51job.com/shanghai/888.html')
      assert.ok(jobs[0].jdText.includes('MCP 工具开发'), `jdText should contain full JD, got ${jobs[0].jdText}`)
      assert.equal(env.closedTargets.length, 1, 'monitor tab closed on close_session')
      assert.equal(bridge._sessions.size, 0)
    } finally {
      store.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
