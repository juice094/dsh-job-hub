import test from 'node:test'
import assert from 'node:assert/strict'
import { createJobStore } from '../store/db.js'
import { buildHostUrl, buildApiKickoffScript, parseApiOut, parseDomResult, resolveCityCode } from '../collector/platforms.js'
import { createBrowserMonitorRunner, normalizeMonitors } from '../collector/browser.js'

test('platform chains: host URLs, city codes and API JSON mappers (51job & zhilian)', () => {
  assert.equal(resolveCityCode('job51', '上海'), '020000')
  assert.equal(resolveCityCode('zhilian', '北京'), '530')
  assert.equal(resolveCityCode('boss', '杭州'), '101210100')
  assert.equal(resolveCityCode('liepin', '深圳'), '050090')
  assert.throws(() => resolveCityCode('boss', '火星'), /未知城市/)

  const kickoff = buildApiKickoffScript('job51', { keyword: '前端 & React', cityCode: '020000', page: 1 })
  assert.ok(kickoff.includes('we.51job.com/api/job/search-pc'))
  assert.ok(kickoff.includes("'started'"), 'kickoff returns synchronous marker, not a Promise')

  const body51 = JSON.stringify({
    status: 1,
    resultbody: { job: { totalCount: 50, items: [{ jobId: 998, jobName: '前端工程师', fullCompanyName: '甲公司', provideSalaryString: '20-30万/年', jobAreaString: '上海·浦东新区', jobHref: 'https://we.51job.com/pc/search?jobId=998', jobDescribe: '<p>React 开发</p>' }] } },
  })
  const p51 = parseApiOut('job51', { done: true, httpStatus: 200, contentType: 'application/json', body: body51 })
  assert.equal(p51.state, 'ready')
  assert.equal(p51.items[0].externalId, '998')
  assert.equal(p51.items[0].city, '上海')
  assert.equal(p51.items[0].jdText, 'React 开发')

  // L0 empty vs L2 abnormal empty vs L3 captcha HTML
  assert.equal(parseApiOut('job51', { done: true, httpStatus: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, resultbody: { job: { totalCount: 0, items: [] } } }) }).state, 'empty')
  const l2 = parseApiOut('job51', { done: true, httpStatus: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, resultbody: { job: { totalCount: 30, items: [] } } }) })
  assert.equal(l2.level, 2)
  const l3 = parseApiOut('job51', { done: true, httpStatus: 200, contentType: 'text/html', body: '<html><body>滑块验证</body></html>' })
  assert.equal(l3.level, 3)

  const bodyZl = JSON.stringify({ code: 200, data: { numTotal: 12, results: [{ number: 'CC123', jobName: '后端工程师', companyName: '乙公司', salary: '20-30K', cityName: '上海', positionURL: 'https://www.zhaopin.com/jobdetail/CC123.htm', jobDesc: 'Java 研发' }] } })
  const pzl = parseApiOut('zhilian', { done: true, httpStatus: 200, contentType: 'application/json', body: bodyZl })
  assert.equal(pzl.state, 'ready')
  assert.equal(pzl.items[0].externalId, 'CC123')
  assert.equal(pzl.items[0].url, 'https://www.zhaopin.com/jobdetail/CC123.htm')
})

test('Boss DOM cards: encryptJobId dedup survives securityId rotation and URL refreshes with latest securityId', () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const puaSalary = '2-3K'.replace(' ', '') // PUA digits get stripped without crashing
  const r1 = parseDomResult('boss', { result: JSON.stringify({ state: 'ready', cards: [{ title: '前端工程师', salary: puaSalary, company: '丙公司', city: '上海·浦东', href: 'https://www.zhipin.com/job_detail/encABC123.html?securityId=SEC1&lid=L1', tags: ['3-5年', '本科'] }] }) })
  assert.equal(r1.state, 'ready')
  assert.equal(r1.items[0].externalId, 'encABC123')
  store.upsertJobs(r1.items, { profile: { keywords: ['前端'] } })

  // Second search run: same encryptJobId, rotated securityId
  const r2 = parseDomResult('boss', JSON.stringify({ state: 'ready', cards: [{ title: '前端工程师', salary: '25-35K', company: '丙公司', city: '上海', href: 'https://www.zhipin.com/job_detail/encABC123.html?securityId=SEC2&lid=L9', tags: [] }] }))
  const u = store.upsertJobs(r2.items)
  assert.equal(u.inserted, 0)
  assert.equal(u.updated + u.duplicates, 1)
  assert.equal(store.listJobs().length, 1)
  assert.ok(store.listJobs()[0].url.includes('securityId=SEC2'), 'url refreshed to latest securityId')
  assert.ok(!store.listJobs()[0].salary.includes(''))
})

test('browser monitor runner: read-only flow, isolated session cleanup, cooldown blocks force-runs until manual clear', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  let t = 1_000_000
  const calls = []
  let mode = 'normal'
  const body51 = JSON.stringify({ status: 1, resultbody: { job: { totalCount: 1, items: [{ jobId: 777, jobName: 'Java工程师', companyName: '丁公司', salary: '20-30K', jobDescribe: 'Spring' }] } } })

  const bridge = {
    healthCheck: async () => ({ ok: true }),
    command: async (action, args, _sig, session) => {
      calls.push({ action, session })
      if (action === 'evaluate' && args.code.includes("return 'started'")) return 'started'
      if (action === 'evaluate' && args.code.includes('__dshJobHubApiOut')) {
        if (mode === 'captcha') return JSON.stringify({ done: true, httpStatus: 200, contentType: 'text/html', body: '<html>安全验证</html>' })
        return JSON.stringify({ done: true, httpStatus: 200, contentType: 'application/json', body: body51 })
      }
      return { ok: true }
    },
  }
  let now = t
  const runner = createBrowserMonitorRunner({
    store,
    bridge,
    now: () => now,
    sleep: async () => { now += 1000 },
    config: { monitorMinIntervalMs: 600000, pollIntervalMs: 500 },
  })
  assert.equal(normalizeMonitors([{ kind: 'job51', keyword: 'Java' }])[0].pages, 1, 'default is 1 page per run')
  const [m] = normalizeMonitors([{ kind: 'job51', keyword: 'Java', city: '上海', pages: 5 }])
  assert.equal(m.pages, 2, 'pages hard-capped to 2 max (no 50-page probing)')
  runner.saveMonitors([m])

  const r1 = await runner.runMonitor(m.id)
  assert.equal(r1.ok, true)
  assert.equal(r1.inserted, 1)
  assert.ok(calls.some(c => c.action === 'close_session'), 'isolated session closed')
  assert.ok(calls.every(c => c.session?.startsWith('dsh-job-hub-collect-')))

  // Rate limit skips without HTTP
  const beforeCalls = calls.length
  const r2 = await runner.runMonitor(m.id)
  assert.equal(r2.skipped, true)
  assert.equal(calls.length, beforeCalls)

  // Force captcha -> L3 2h cooldown
  now += 700000
  mode = 'captcha'
  const r3 = await runner.runMonitor(m.id)
  assert.equal(r3.blocked, true)
  assert.equal(r3.level, 3)

  // Force=true still cannot bypass L3 cooldown
  calls.length = 0
  const r4 = await runner.runMonitor(m.id, { force: true })
  assert.equal(r4.skipped, true)
  assert.equal(r4.reason, 'platform_cooldown')
  assert.equal(calls.length, 0)

  // User verifies browser manually and clears cooldown
  runner.clearCooldown('job51')
  mode = 'normal'
  now += 700000
  const r5 = await runner.runMonitor(m.id, { force: true })
  assert.equal(r5.ok, true)
})
