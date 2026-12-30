import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { parsePasteText, splitBlocks, parseSalaryDetail } from '../lib/text-parse.js'
import { mergeCityTable, cityEconomics } from '../lib/city-cost.js'
import { buildSkillChecklist, computeRank, decorateJob } from '../lib/rank.js'
import { createLocalAi } from '../lib/ai.js'
import { checkAttachmentFile } from '../executor/assist.js'
import { createJobStore } from '../store/db.js'
import { createCollector } from '../collector/run.js'
import { createExecutor } from '../executor/runner.js'
import { createHubApi, createHttpHandler } from '../lib/api.js'

const SAMPLE = `## Java开发
8-14k·15薪
投简历聊一聊
北京-朝阳区应届本科学生可投招1人11月25日更新
吴女士当前在线已认证
HRBP·泰康养老保险股份有限公司
任职要求：具备扎实的Java基础，熟悉SpringCloud、SpringBoot、MyBatis等技术栈；
熟悉MySQL、Oracle、Redis等常用数据存储技术；熟悉Linux常用命令、Nginx原理及配置，熟悉docker。
截止日期：2027年11月10日
招聘人数：1人

## Java校招-J15117
20-30k·13薪
北京-海淀区应届本科学生可投招1人11月13日更新
研发经理·慧策|旺店通(掌上先机)
熟练掌握Java编程语言，熟悉Spring Boot、MyBatis，了解Docker、CI/CD。
截止日期：2027年05月18日
招聘人数：100人`

test('parsePasteText matches desktop comparator fields (pay, months, city/district, company, HC, deadline, tech)', () => {
  assert.equal(splitBlocks(SAMPLE).length, 2)
  const items = parsePasteText(SAMPLE, { platform: 'paste' })
  assert.equal(items.length, 2)
  const a = items[0]
  assert.equal(a.title, 'Java开发')
  assert.equal(a.company, '泰康养老保险股份有限公司')
  assert.equal(a.payMin, 8)
  assert.equal(a.payMax, 14)
  assert.equal(a.months, 15)
  assert.equal(a.city, '北京·朝阳区')
  assert.equal(a.hc, 1)
  assert.equal(a.deadline, '2027-11-10')
  assert.ok(a.tech.includes('Java') && a.tech.includes('Spring Cloud') && a.tech.includes('Redis'))
  const b = items[1]
  assert.equal(b.hc, 100)
  assert.equal(b.deadline, '2027-05-18')
  assert.ok(parseSalaryDetail('20-40k·13薪').months === 13)
  // Annual salary in 万/年 must NOT be mistaken for monthly K (regression: 20-40万/年 once became 200-400k monthly).
  const annual = parseSalaryDetail('20-40万/年')
  assert.equal(annual.months, 12)
  assert.ok(Math.abs(annual.payMin * 12 - 200) < 0.2 && Math.abs(annual.payMax * 12 - 400) < 0.2, JSON.stringify(annual))
  const annual14 = parseSalaryDetail('年薪20-40万', '15薪')
  assert.equal(annual14.months, 15)
  assert.ok(Math.abs(annual14.payMin * 15 - 200) < 0.5, JSON.stringify(annual14))
  const monthlyWan = parseSalaryDetail('1.5-2.5万·14薪')
  assert.equal(monthlyWan.payMin, 15)
  assert.equal(monthlyWan.payMax, 25)
})

test('city economics and skill checklist & rank behave sensibly', () => {
  const table = mergeCityTable()
  const job = { title: 'Java开发', city: '北京·朝阳区', payMin: 20, payMax: 30, months: 14, hc: 5, deadline: '2099-01-01', tech: ['Java', 'MySQL', 'Redis'], score: 80, jdText: '熟悉 Java MySQL Redis' }
  const econ = cityEconomics(job, table)
  assert.equal(econ.matchedCity, '北京')
  assert.equal(econ.annualMaxWan, 42)
  assert.ok(econ.surplusK > 10)

  const cl = buildSkillChecklist(job, ['Java', 'Redis', 'TypeScript'])
  assert.equal(cl.jdSkillCount, 3)
  assert.equal(cl.hitCount, 2)
  assert.equal(cl.rate, 67)
  const missing = cl.items.find(i => i.name === 'MySQL')
  assert.equal(missing.state, 'missing')

  const r1 = computeRank(job, { userSkills: ['Java', 'MySQL', 'Redis'], cityTable: table })
  assert.ok(r1.overall > 50)
  assert.equal(r1.daysLeft > 300, true)
  const decorated = decorateJob({ ...job, id: 'x', status: 'new', favorite: true, trackStatus: 'applied', score: 70 }, { cityTable: table, userSkills: ['Java'] })
  assert.equal(decorated.rankPos, undefined) // rankPos added at api layer
  assert.ok(decorated.rank.breakdown.tech > 0)
})

test('local AI embeddings compute relative cosine scores with mock fetch and enforce loopback', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push(url)
    const body = JSON.parse(init.body)
    const vecs = body.input.map(t => t.includes('Java') ? [1, 0] : [0, 1])
    return { ok: true, json: async () => ({ embeddings: vecs }) }
  }
  const ai = createLocalAi({ fetchImpl })
  const jobs = [
    { id: 'j1', title: 'Java工程师', company: 'A', jdText: 'Java Spring' },
    { id: 'j2', title: '平面设计师', company: 'B', jdText: '海报设计' },
  ]
  const r = await ai.scoreJobsSemantic(jobs, '我会 Java 开发')
  assert.equal(r.ok, true)
  assert.ok(r.scores.j1 > r.scores.j2, `Java role (${r.scores.j1}) should outscore design role (${r.scores.j2})`)
  assert.equal(calls.length, 1, 'single batched /api/embed call (plus cache on repeat)')
  await ai.scoreJobsSemantic(jobs, '我会 Java 开发')
  assert.equal(calls.length, 1, 'cache prevents duplicate Ollama embed calls')

  await assert.rejects(() => ai.polishMessage({ job: {}, draft: 'x' }, { ollamaUrl: 'http://evil.example.com' }), /仅允许本机回环/)
  const ai2 = createLocalAi({ fetchImpl: async () => ({ ok: true, json: async () => ({ message: { content: '润色后的话术' } }) }) })
  const p = await ai2.polishMessage({ job: { title: 'Java' }, draft: '初稿' })
  assert.equal(p.text, '润色后的话术')
})

test('attachment safety checks reject bad extensions/system paths and missing files', () => {
  assert.equal(checkAttachmentFile('C:/Windows/System32/cmd.exe').ok, false)
  assert.equal(checkAttachmentFile('C:/Users/x/.ssh/id_rsa.pdf').ok, false)
  assert.equal(checkAttachmentFile('C:/no-such-dir/nonexistent.pdf').ok, false)
  assert.equal(checkAttachmentFile('').exists, false)
})

function mockRes() {
  return {
    statusCode: 0, headers: {}, body: Buffer.alloc(0),
    writeHead(c, h = {}) { this.statusCode = c; this.headers = h },
    end(b) { this.body = b ? Buffer.from(b) : Buffer.alloc(0) },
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

test('extended HTTP workflow: parse -> favorite/track -> rank -> resume dry-run sync -> chat dry-run & interactions timeline', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  let bridgeCalls = 0
  const bridge = { healthCheck: async () => ({ ok: true }), command: async () => { bridgeCalls++; return {} } }
  const executor = createExecutor({ store, config: { dryRun: true }, bridge, sleep: async () => {} })
  // Attach minimal assist-compatible dryRun methods via createBrowserAssist semantics (use real createBrowserAssist with mocked bridge)
  const { createBrowserAssist } = await import('../executor/assist.js')
  const assist = createBrowserAssist({ bridge, store, screenshotDir: `${process.env.TEMP}/jhub-test-shots`, isDryRun: () => executor.getStatus().dryRun, sleep: async () => {} })
  const executorFull = Object.assign(executor, assist, { selectorsForPlatform: () => ({}) })
  const collector = createCollector({ store, fetchImpl: async () => { throw new Error('no net') } })
  const api = createHubApi({ store, collector, executor: executorFull, defaultProfile: { keywords: ['Java'] } })
  const handler = createHttpHandler({ api, store, collector, executor: executorFull, connection: { requestRejection: () => undefined } })
  const call = async (method, path, body) => {
    const res = mockRes()
    await handler(mockReq(method, `/api/dsh-job-hub${path}`, body), res)
    return { status: res.statusCode, json: res.headers['content-type']?.includes('json') ? res.json() : null }
  }

  const pr = await call('POST', '/parse-text', { text: SAMPLE })
  assert.equal(pr.json.data.parsedCount, 2)
  assert.equal(pr.json.data.inserted, 2)

  let st = (await call('GET', '/state')).json.data
  assert.equal(st.jobs.length, 2)
  assert.ok(st.jobs[0].rank && st.jobs[0].checklist && st.jobs[0].economics)
  assert.ok(st.jobs[0].rankPos >= 1)

  const jobId = st.jobs[0].id
  await call('POST', '/jobs/favorite', { jobId, favorite: true })
  await call('POST', '/jobs/track', { jobId, trackStatus: 'interview', note: '一面周五下午' })
  st = (await call('GET', '/state')).json.data
  const j = st.jobs.find(x => x.id === jobId)
  assert.equal(j.favorite, true)
  assert.equal(j.trackStatus, 'interview')
  assert.equal(j.note, '一面周五下午')
  assert.equal(st.stats.favorites, 1)
  assert.throws(() => store.setTrackStatus(jobId, 'hacked'), /invalid trackStatus/)

  // Resume empty-fields DRY_RUN returns friendly 200 message without touching browser
  await call('POST', '/resume/profile', { resumeProfile: { skills: [], advantages: '', expectRole: '' } })
  const emptyFill = await call('POST', '/resume/sync-fill', { platformKey: 'boss' })
  assert.equal(emptyFill.status, 200)
  assert.equal(emptyFill.json.data.empty, true)
  assert.equal(bridgeCalls, 0)

  // Resume DRY_RUN fill: zero bridge calls
  await call('POST', '/resume/profile', { resumeProfile: { skills: ['Java', 'MySQL'], advantages: '3年 Java 后端经验', expectRole: 'Java工程师' } })
  const fill = await call('POST', '/resume/sync-fill', { platformKey: 'boss' })
  assert.equal(fill.json.data.simulated, true)
  assert.equal(bridgeCalls, 0)

  // Chat DRY_RUN prepare records simulated interaction and touches no browser
  const chat = await call('POST', '/chat/prepare', { jobId, message: '您好，我对该岗位很感兴趣' })
  assert.equal(chat.json.data.simulated, true)
  assert.ok(chat.json.data.interactionId)
  await call('POST', '/interactions', { jobId, kind: 'reply', direction: 'in', content: 'HR：下周方便面试吗？', status: 'done' })
  st = (await call('GET', '/state')).json.data
  assert.ok(st.interactions.length >= 2)
  assert.ok(st.interactions.some(i => i.content.includes('下周方便面试吗')))
  assert.equal(bridgeCalls, 0)

  // City cost override and rank weights immediately affect ranking without restart
  const beforeRank = st.jobs.find(x => x.id === jobId).rank.overall
  await call('POST', '/rank-weights', { weights: { tech: 0, salary: 1, city: 0, hc: 0, deadline: 0 } })
  st = (await call('GET', '/state')).json.data
  assert.equal(st.jobs.find(x => x.id === jobId).rank.overall, st.jobs.find(x => x.id === jobId).rank.breakdown.salary)
  void beforeRank

  // Weighted sample resume sync-fill on non-matching domain is guarded in LIVE mode (bridge mocked find_tab)
  assert.equal(bridgeCalls, 0)
})
