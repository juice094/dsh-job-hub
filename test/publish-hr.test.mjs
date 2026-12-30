import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePublishTs } from '../lib/text-parse.js'
import { parseApiOut } from '../collector/platforms.js'
import { filterMonitorItems } from '../collector/browser.js'
import { createJobStore, normalizeJobInput, jobMatchesListFilters } from '../store/db.js'

test('parsePublishTs converts China local datetime deterministically to epoch ms', () => {
  assert.equal(parsePublishTs('2026-12-30 08:00:00'), Date.UTC(2026, 11, 30, 0, 0, 0))
  assert.equal(parsePublishTs(''), 0)
  assert.equal(parsePublishTs('bad'), 0)
})

test('parseApiOut extracts 51job publishTime, composed hrActive and applyTimeText tag', () => {
  const raw = JSON.stringify({
    done: true,
    httpStatus: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      status: 1,
      resultbody: {
        job: {
          totalCount: 1,
          items: [{
            jobId: 555, jobName: 'AI Agent实习生', jobAreaString: '上海', provideSalaryString: '200元/天',
            jobDescribe: '做 Agent', issueDateString: '2026-12-29 10:00:00', hrActiveStatusGreen: '刚刚活跃', hrIsOnline: false,
            onlineHrLabelList: ['1分钟前回复', '喜欢聊天'], applyTimeText: '12小时前有人投递', degreeString: '本科', workYearString: '无需经验',
          }],
        },
      },
    }),
  })
  const r = parseApiOut('job51', raw)
  assert.equal(r.state, 'ready')
  const j = r.items[0]
  assert.equal(j.publishTime, '2026-12-29 10:00:00')
  assert.equal(j.hrActive, '刚刚活跃 · 1分钟前回复')
  assert.ok(j.tags.includes('12小时前有人投递'))
})

test('store persists publish/hr columns, refreshes on duplicate without fake update, and supports filters', () => {
  const nowMs = parsePublishTs('2026-12-30 12:00:00')
  const store = createJobStore({ dbPath: ':memory:', now: () => nowMs })
  try {
    const base = { platform: '51job', externalId: '9001', title: 'Agent实习', city: '上海', salary: '200元/天', jdText: 'JD', publishTime: '2026-12-29 08:00:00', hrActive: '在线' }
    const r1 = store.upsertJobs([base], { profile: {} })
    assert.equal(r1.inserted, 1)
    // Re-seen duplicate with updated HR active status: must count as duplicate (not updated) and refresh hrActive
    const r2 = store.upsertJobs([{ ...base, hrActive: '刚刚活跃 · 1分钟前回复' }], { profile: {} })
    assert.equal(r2.duplicates, 1)
    assert.equal(r2.updated, 0)
    const rows = store.listJobs({ status: 'new' })
    assert.equal(rows[0].hrActive, '刚刚活跃 · 1分钟前回复')
    assert.equal(rows[0].publishTs, parsePublishTs('2026-12-29 08:00:00'))

    // maxPublishDays filter excludes an older job without mutating it
    store.upsertJobs([{ ...base, externalId: '9002', title: '老岗', publishTime: '2026-11-01 08:00:00', hrActive: '' }], { profile: {} })
    const fresh = store.listJobs({ status: 'new', maxPublishDays: 7, nowMs })
    assert.equal(fresh.length, 1)
    assert.equal(fresh[0].externalId, '9001')
    assert.equal(store.listJobs({ status: 'new', activeHrOnly: true, nowMs }).length, 1)
    // Old 60-day job can be excluded by monitor pre-filter
    const kept = filterMonitorItems([{ title: '老', publishTime: '2026-11-01 08:00:00' }, { title: '新', publishTime: '2026-12-29 08:00:00' }], { maxPublishAgeDays: 14 }, nowMs)
    assert.deepEqual(kept.map(x => x.title), ['新'])
  } finally {
    store.close()
  }
})
