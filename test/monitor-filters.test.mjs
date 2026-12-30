import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanExtraParams, buildHostUrl, buildApiKickoffScript, resolveCityCode } from '../collector/platforms.js'
import { normalizeMonitors, filterMonitorItems, createBrowserMonitorRunner } from '../collector/browser.js'
import { createJobStore, jobMatchesListFilters } from '../store/db.js'

test('multi-city jobArea codes and query-layer list filters work without mutating rows', () => {
  assert.equal(resolveCityCode('job51', '010000,020000,040000,080200,030200'), '010000,020000,040000,080200,030200')
  assert.throws(() => resolveCityCode('job51', '010000,abc'))
  assert.equal(jobMatchesListFilters({ tags: ['本科', '2-4年'], title: 'Java开发' }, { campusOnly: true }), false)
  assert.equal(jobMatchesListFilters({ tags: ['本科', '无需经验'], title: 'AI实习' }, { campusOnly: true }), true)
  assert.equal(jobMatchesListFilters({ tags: ['硕士', '无需经验'], title: 'AI实习' }, { campusOnly: true, degrees: ['本科'] }), false)

  const store = createJobStore({ dbPath: ':memory:' })
  try {
    store.upsertJobs([
      { platform: '51job', externalId: 'a', title: '上海AI实习', city: '上海', tags: ['本科', '无需经验'], jdText: 'x' },
      { platform: '51job', externalId: 'b', title: '莆田AI社招', city: '莆田', tags: ['本科', '2-4年'], jdText: 'x' },
      { platform: '51job', externalId: 'c', title: '北京硕士岗', city: '北京', tags: ['硕士', '无需经验'], jdText: 'x' },
    ], { profile: {} })
    const filtered = store.listJobs({ status: 'new', cities: ['上海', '北京'], campusOnly: true, degrees: ['本科'] })
    assert.deepEqual(filtered.map(j => j.title), ['上海AI实习'])
    // Stored row count unchanged (query filter only, no destructive cleanup)
    assert.equal(store.listJobs({ status: 'new', limit: 50 }).length, 3)
  } finally {
    store.close()
  }
})

test('cleanExtraParams keeps filter codes and rejects reserved override keys', () => {
  const cleaned = cleanExtraParams({ jobType: '03', degree: '04', jobArea: '020000', pageNum: '99', 'bad-key!': 'x' })
  assert.deepEqual(cleaned, { jobType: '03', degree: '04' })
  const u = buildHostUrl('job51', { keyword: 'AI Agent', cityCode: '000000', extraParams: { jobType: '03', degree: '04', jobArea: '020000' } })
  assert.ok(u.startsWith('https://we.51job.com/pc/search?jobArea=000000&keyword=AI%20Agent&'))
  assert.ok(u.includes('jobType=03') && u.includes('degree=04') && !u.includes('jobArea=020000'))
  // Backward compatibility: empty extraParams keeps legacy string byte-identical
  assert.equal(buildHostUrl('job51', { keyword: 'Java', cityCode: '020000' }), 'https://we.51job.com/pc/search?jobArea=020000&keyword=Java')
})

test('buildApiKickoffScript embeds verified job51 filter params in API URL', () => {
  const script = buildApiKickoffScript('job51', { keyword: 'AI Agent', cityCode: '020000', page: 1, extraParams: { jobType: '03', degree: '04' } })
  const m = script.match(/fetch\("([^"]+)"/)
  assert.ok(m, 'kickoff script must contain fetch URL')
  const u = new URL(m[1])
  assert.equal(u.searchParams.get('jobType'), '03')
  assert.equal(u.searchParams.get('degree'), '04')
  assert.equal(u.searchParams.get('jobArea'), '020000')
})

test('filterMonitorItems enforces degreeAllow/workYearAllow on API tags', () => {
  const items = [
    { title: 'A', degree: '本科', workYear: '在校生/应届生' },
    { title: 'B', degree: '硕士', workYear: '无需经验' },
    { title: 'C', degree: '本科', workYear: '3年及以上' },
  ]
  const kept = filterMonitorItems(items, { degreeAllow: '^本科$', workYearAllow: '在校|无需经验' })
  assert.deepEqual(kept.map(x => x.title), ['A'])
  assert.deepEqual(normalizeMonitors([{ kind: 'job51', keyword: 'AI Agent', extraParams: { degree: '04' }, degreeAllow: '^本科$' }])[0].degreeAllow, '^本科$')
})

test('runMonitor applies filter before upsert and reports filtered count', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  const body = JSON.stringify({
    status: 1,
    resultbody: {
      job: {
        totalCount: 2,
        items: [
          { jobId: 1, jobName: 'AI Agent实习', jobHref: 'https://jobs.51job.com/1.html', jobDescribe: 'Agent开发', degreeString: '本科', workYearString: '在校生/应届生' },
          { jobId: 2, jobName: '资深AI专家', jobHref: 'https://jobs.51job.com/2.html', jobDescribe: '资深专家', degreeString: '硕士', workYearString: '5年及以上' },
        ],
      },
    },
  })
  try {
    const bridge = {
      healthCheck: async () => ({ ok: true }),
      command: async (action, args) => {
        if (action === 'evaluate' && args.code.includes("return 'started'")) return 'started'
        if (action === 'evaluate' && args.code.includes('__dshJobHubApiOut')) return JSON.stringify({ done: true, httpStatus: 200, contentType: 'application/json', body })
        return { ok: true }
      },
    }
    const runner = createBrowserMonitorRunner({ store, bridge, sleep: async () => {}, config: { pollIntervalMs: 10 } })
    runner.saveMonitors([{ id: 'm-filter', kind: 'job51', keyword: 'AI Agent', extraParams: { jobType: '03', degree: '04' }, degreeAllow: '^本科$', workYearAllow: '在校|无需经验' }])
    const r = await runner.runMonitor('m-filter')
    assert.equal(r.ok, true)
    assert.equal(r.fetched, 2)
    assert.equal(r.inserted, 1)
    assert.equal(r.filtered, 1)
    assert.deepEqual(store.listJobs({ status: 'new' }).map(j => j.title), ['AI Agent实习'])
  } finally {
    store.close()
  }
})
