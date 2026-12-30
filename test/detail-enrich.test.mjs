import test from 'node:test'
import assert from 'node:assert/strict'
import { detailPlatformFromUrl, buildDetailExtractScript, parseDetailResult } from '../lib/detail-extract.js'
import { createDetailEnricher } from '../lib/detail-enrich.js'
import { createJobStore } from '../store/db.js'

function runDetailScript(platform, { selectorMap = {}, leaves = [], bodyText = '', title = '职位详情', windowExtra = {} } = {}) {
  const script = buildDetailExtractScript(platform)
  const makeEl = (t, top = 100, width = 400) => ({ innerText: t, textContent: t, childElementCount: 0, getBoundingClientRect: () => ({ width, height: 20, top }) })
  const doc = {
    title,
    body: { innerText: bodyText },
    querySelectorAll(sel) {
      if (sel === 'span, div') return leaves.map(l => ({ childElementCount: l.children || 0, innerText: l.text, getBoundingClientRect: () => ({ width: 100, height: 20, top: l.top ?? 120 }) }))
      return (selectorMap[sel] || []).map(t => makeEl(t))
    },
  }
  const fn = new Function('document', 'window', 'location', `return ${script}`)
  return parseDetailResult(fn(doc, windowExtra, { href: 'https://jobs.example.test/' }))
}

test('detailPlatformFromUrl enforces domain whitelist including dot boundary', () => {
  assert.equal(detailPlatformFromUrl('https://jobs.51job.com/shanghai/123.html'), '51job')
  assert.equal(detailPlatformFromUrl('https://www.zhaopin.com/jobdetail/CC1.htm'), 'zhilian')
  assert.equal(detailPlatformFromUrl('https://www.liepin.com/a/123.shtml'), 'liepin')
  assert.equal(detailPlatformFromUrl('https://q.yingjiesheng.com/jobdetail/1.html'), 'yingjiesheng')
  assert.equal(detailPlatformFromUrl('https://evil51job.com/job/1'), '')
  assert.equal(detailPlatformFromUrl('https://evil.example.com/'), '')
  assert.equal(detailPlatformFromUrl('not a url'), '')
})

test('buildDetailExtractScript runs on DOM and extracts JD plus header degree/workYear, strips label prefixes', () => {
  const liepinJd = '职位介绍\n' + '岗位职责：负责 Agent 平台开发，精通 Java，熟悉 MCP 与 RAG。\n'.repeat(12)
  const r = runDetailScript('liepin', {
    selectorMap: { 'section.job-intro-container': [liepinJd] },
    leaves: [
      { text: '5-10年', top: 200 }, { text: '本科', top: 210 },
      { text: '1年以下', top: 1600 }, // bottom recommendation card must be ignored
    ],
  })
  assert.equal(r.state, 'ok')
  assert.equal(r.degree, '本科')
  assert.equal(r.workYear, '5-10年')
  assert.ok(!r.jdText.startsWith('职位介绍'))
  assert.ok(r.jdText.length > 200)

  const yjsJd = '职位信息\n\n岗位职责\n' + '基于 Spring AI 开发 RAG 复习服务与混合检索。'.repeat(15)
  const r2 = runDetailScript('yingjiesheng', {
    selectorMap: { '.detail-content-common.jobinfo': [yjsJd] },
    leaves: [{ text: '无需经验', top: 150 }, { text: '本科', top: 155 }],
  })
  assert.equal(r2.state, 'ok')
  assert.equal(r2.workYear, '无需经验')
  assert.ok(!r2.jdText.startsWith('职位信息'))

  const zlJd = '岗位职责：' + '调用大模型接口开发应用功能。'.repeat(30)
  const rZl = runDetailScript('zhilian', {
    selectorMap: { '.describtion-card__detail-content': [zlJd.slice(0, 200)] },
    windowExtra: { __INITIAL_STATE__: { jobDetail: { detailedPosition: { education: '本科', workingExp: '经验不限', description: zlJd } } } },
  })
  assert.equal(rZl.degree, '本科')
  assert.equal(rZl.workYear, '经验不限')
  assert.ok(rZl.jdText.length >= 200)

  assert.equal(runDetailScript('51job', { bodyText: '请完成安全验证 拖动下方滑块' }).state, 'blocked')
  assert.equal(runDetailScript('51job', { bodyText: '该职位已下架，看看其他机会' }).state, 'closed')
})

test('createDetailEnricher updates store fields, enforces domain & batch cap and halts on risk wall', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    store.upsertJobs([
      { platform: 'liepin', externalId: '1', title: 'Agent开发', url: 'https://www.liepin.com/job/1.shtml', salary: '15-20k', jdText: '' },
      { platform: 'liepin', externalId: '2', title: 'Agent开发2', url: 'https://evil.example.com/2', jdText: '' },
      ...[3, 4, 5, 6, 7, 8].map(n => ({ platform: 'liepin', externalId: String(n), title: `岗${n}`, url: `https://www.liepin.com/job/${n}.shtml`, jdText: '' })),
    ], { profile: {} })
    const jobs = store.listJobs({ status: 'new' })
    const jdUrl = jobs.find(j => j.externalId === '1').id
    let navCount = 0
    let blockedUrl = ''
    const fakeBridge = {
      command: async (action, args) => {
        if (action === 'navigate') {
          navCount++
          if (args.url === blockedUrl) return { ok: true }
          return { ok: true }
        }
        if (action === 'evaluate') {
          return JSON.stringify({ state: 'ok', jdText: '岗位职责：' + '精通 Java、熟悉 Spring Boot 与 Redis。'.repeat(20), degree: '本科', workYear: '5-10年' })
        }
        return { ok: true }
      },
    }
    const enr = createDetailEnricher({ store, bridge: fakeBridge, sleep: async () => {}, intervalMs: 1 })
    const one = await enr.enrichOne(jdUrl)
    assert.equal(one.ok, true)
    assert.equal(one.workYear, '5-10年')
    assert.ok(one.jdLen > 200)
    const saved = store.getJob(jdUrl)
    assert.equal(saved.workYear, '5-10年')
    assert.equal(saved.degree, '本科')
    assert.ok(saved.tech.includes('Java'))

    const bad = await enr.enrichOne(jobs.find(j => j.externalId === '2').id)
    assert.equal(bad.ok, false)
    assert.equal(bad.reason, 'no_supported_url')

    navCount = 0
    const ids = jobs.filter(j => j.externalId !== '2').map(j => j.id)
    await enr.enrichBatch(ids, { max: 5 })
    assert.equal(navCount, 5, 'batch cap must never exceed 5 navigations')

    // Risk wall halts remaining items
    navCount = 0
    blockedUrl = ids[0] ? (store.getJob(ids[0]).url || '') : ''
    const enrBlock = createDetailEnricher({
      store,
      bridge: { command: async (action, args) => {
        if (action === 'navigate') { navCount++; return { ok: true } }
        if (action === 'evaluate') return JSON.stringify({ state: 'blocked' })
        return { ok: true }
      } },
      sleep: async () => {}, intervalMs: 1,
    })
    const rb = await enrBlock.enrichBatch(ids, { max: 5 })
    assert.equal(rb.halted, true)
    assert.equal(navCount, 1, 'must stop immediately after first risk wall')
  } finally {
    store.close()
  }
})
