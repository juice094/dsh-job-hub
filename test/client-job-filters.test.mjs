import test from 'node:test'
import assert from 'node:assert/strict'
import { monitorPresetSpec, describeMonitorFilters, jobMatchesPanelFilters, jobSearchHaystack, _clearHaystackCacheForTest, jobMatchesTrackFilter, cleanSalaryText, jobSalaryText, inboxPlatformMatches, buildActiveFilterChips, MORE_FILTER_CHIP_KEYS } from '../src/client/job-filters.js'

test('jobSalaryText falls back to payMin/payMax and inboxPlatformMatches handles job51 vs 51job keys', () => {
  assert.equal(jobSalaryText({ salary: '30-45k3', payMin: 30, payMax: 45 }), '30-45k')
  assert.equal(jobSalaryText({ salary: '', payMin: 16, payMax: 24 }), '16-24k')
  assert.equal(jobSalaryText({}), '')
  assert.equal(inboxPlatformMatches('job51', '51job'), true)
  assert.equal(inboxPlatformMatches('51job', 'job51'), true)
  assert.equal(inboxPlatformMatches('liepin', 'job51'), false)
  assert.equal(inboxPlatformMatches('liepin', ''), true)
})
import { platformLabel } from '../src/client/api.js'

test('trackFilter distinguishes all vs untracked vs specific stage', () => {
  const untracked = { trackStatus: '' }
  const applied = { trackStatus: 'applied' }
  assert.equal(jobMatchesTrackFilter(untracked, 'all'), true)
  assert.equal(jobMatchesTrackFilter(applied, 'all'), true)
  assert.equal(jobMatchesTrackFilter(untracked, ''), true)
  assert.equal(jobMatchesTrackFilter(applied, ''), false)
  assert.equal(jobMatchesTrackFilter(applied, 'applied'), true)
  assert.equal(jobMatchesTrackFilter(untracked, 'applied'), false)
})

test('cleanSalaryText strips glued work-year tail digits without breaking annual or month labels', () => {
  assert.equal(cleanSalaryText('55-85k·15薪5'), '55-85k·15薪')
  assert.equal(cleanSalaryText('30-45k3'), '30-45k')
  assert.equal(cleanSalaryText('95-140k3'), '95-140k')
  assert.equal(cleanSalaryText('1.8-3.5万·16薪'), '1.8-3.5万·16薪')
  assert.equal(cleanSalaryText('20-40万/年'), '20-40万/年')
  assert.equal(cleanSalaryText('8千-1.6万'), '8千-1.6万')
  assert.equal(cleanSalaryText('15-25K'), '15-25K')
  assert.equal(cleanSalaryText(''), '')
})

test('buildActiveFilterChips reports active chips and collapsed more-filter count accurately', () => {
  const chips = buildActiveFilterChips({
    favOnly: true, trackFilter: '', platformFilter: 'liepin', cityFilter: '上海',
    experienceRule: 'le_1y', degreeFilter: '本科,大专', maxPublishDays: 7,
    activeHrOnly: true, hasFullJd: false, showArchived: false,
  }, {
    trackLabel: () => '未登记',
    platformLabel,
    experienceLabel: () => '1年以内',
  })
  const labels = chips.map(c => c.label)
  assert.deepEqual(labels, ['仅收藏', '阶段：未登记', '平台：猎聘', '城市：上海', '1年以内', '学历：本科/大专', '近7天发布', 'HR活跃'])
  assert.equal(chips.filter(c => MORE_FILTER_CHIP_KEYS.has(c.key)).length, 6)
  assert.equal(platformLabel('remotive-ai'), 'Remotive')
  assert.equal(platformLabel('jobicy'), 'Jobicy')
  assert.equal(platformLabel('yingjiesheng'), '应届生')
})

test('describeMonitorFilters maps native platform codes and jobSearchHaystack caches & normalizes text', () => {
  const zLabels = describeMonitorFilters({ extraParams: { el: '4', we: '-1' }, workTypeAllow: '实习' })
  assert.ok(zLabels.includes('本科') && zLabels.includes('经验不限') && zLabels.includes('性质:实习'))
  const lpLabels = describeMonitorFilters({ extraParams: { workYearCode: '2' }, degreeAllow: '^本科$' })
  assert.ok(lpLabels.includes('实习') && lpLabels.includes('本科'))
  assert.equal(lpLabels.filter(x => x === '实习').length, 1)

  _clearHaystackCacheForTest()
  const job = { id: 'c1', title: 'AI Agent', company: '甲公司', city: '上海', jdText: '精通 Java', contentHash: 'h1' }
  const h1 = jobSearchHaystack(job)
  assert.ok(h1.includes('java') && h1.includes('ai agent'))
  job.jdText = '被外部原地修改但 hash 不变' // cached object content
  assert.equal(jobSearchHaystack(job), h1, 'same contentHash must reuse cached haystack')
  assert.equal(jobMatchesPanelFilters({ title: '实习岗', tags: ['本科', '实习'] }, { campusOnly: true }), true)
})
import { normalizeMonitors } from '../collector/browser.js'

test('monitor presets match normalizeMonitors whitelist fields and produce readable badges', () => {
  for (const preset of ['intern', 'campus']) {
    const spec = monitorPresetSpec('job51', preset)
    const [norm] = normalizeMonitors([{ kind: 'job51', keyword: 'AI Agent', ...spec }])
    assert.deepEqual(norm.extraParams, spec.extraParams)
    assert.equal(norm.degreeAllow, '^本科$')
    assert.ok(norm.workYearAllow.length > 0)
  }
  const b = monitorPresetSpec('boss', 'intern')
  assert.deepEqual(b.extraParams, { jobType: '1902', degree: '203' })
  assert.deepEqual(monitorPresetSpec('zhilian', 'intern').extraParams, { el: '4', we: '-1' })
  assert.deepEqual(monitorPresetSpec('liepin', 'intern').extraParams, { workYearCode: '2' })
  assert.deepEqual(monitorPresetSpec('liepin', 'campus').extraParams, { workYearCode: '1' })
  assert.ok(describeMonitorFilters({ extraParams: { jobType: '03', degree: '04' }, degreeAllow: '^本科$' }).includes('本科'))
  assert.ok(describeMonitorFilters({}).includes('不限经验/学历'))
})

test('jobMatchesPanelFilters filters cities, campus experience tags and degree tags client-side', () => {
  const jobs = [
    { title: 'Agent实习生', city: '上海·浦东', tags: ['本科', '无需经验'] },
    { title: 'Java社招', city: '北京', tags: ['本科', '2-4年'] },
    { title: 'AI岗硕士要求', city: '深圳', tags: ['硕士', '无需经验'] },
  ]
  const hit = jobs.filter(j => jobMatchesPanelFilters(j, { cityFilter: '北京,上海', campusOnly: true, degrees: ['本科'] }))
  assert.deepEqual(hit.map(j => j.title), ['Agent实习生'])
})
