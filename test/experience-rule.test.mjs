import test from 'node:test'
import assert from 'node:assert/strict'
import { parseExperienceInfo, experienceRuleMatches, EXPERIENCE_RULES } from '../lib/experience-rule.js'
import { createJobStore, jobMatchesListFilters } from '../store/db.js'
import { jobMatchesPanelFilters } from '../src/client/job-filters.js'

test('parseExperienceInfo normalizes cross-platform workYear variants', () => {
  assert.equal(parseExperienceInfo('无需经验', []).kind, 'none')
  assert.equal(parseExperienceInfo('经验不限', []).kind, 'none')
  assert.equal(parseExperienceInfo('在校生/应届生', []).kind, 'fresh')
  assert.equal(parseExperienceInfo('实习', []).kind, 'intern')
  assert.deepEqual(parseExperienceInfo('1年以下', []), { raw: '1年以下', kind: 'range', minYears: 0, maxYears: 1 })
  assert.equal(parseExperienceInfo('1-3年', []).maxYears, 3)
  assert.equal(parseExperienceInfo('5年以上', []).kind, 'at_least')
  assert.equal(parseExperienceInfo('', ['本科', '在校生/应届生']).kind, 'fresh')
})

test('experienceRuleMatches supports intern/fresh/no_exp/le_1y/le_3y and senior title guard', () => {
  const j = (title, wy, tags = []) => ({ title, workYear: wy, tags })
  assert.equal(experienceRuleMatches(j('Java实习生', '无需经验'), 'intern'), true)
  assert.equal(experienceRuleMatches(j('后端开发', '实习', ['本科']), 'intern'), true)
  assert.equal(experienceRuleMatches(j('后端工程师', '无需经验'), 'intern'), false)

  assert.equal(experienceRuleMatches(j('AI应届校招', '无需经验'), 'fresh'), true)
  assert.equal(experienceRuleMatches(j('AI实习', '在校生/应届生'), 'fresh'), true)
  assert.equal(experienceRuleMatches(j('AI开发', '经验不限'), 'fresh'), false)

  assert.equal(experienceRuleMatches(j('AI开发', '经验不限'), 'no_exp'), true)
  assert.equal(experienceRuleMatches(j('AI开发', '在校生/应届生'), 'no_exp'), false)

  assert.equal(experienceRuleMatches(j('后端开发', '1年以下'), 'le_1y'), true)
  assert.equal(experienceRuleMatches(j('后端开发', '1-3年'), 'le_1y'), false)
  assert.equal(experienceRuleMatches(j('后端开发', '1-3年'), 'le_3y'), true)
  assert.equal(experienceRuleMatches(j('后端开发', '3-5年'), 'le_3y'), false)
  // Senior title guard even when tag says 经验不限
  assert.equal(experienceRuleMatches(j('AI平台架构师总监', '经验不限'), 'le_1y'), false)
  assert.equal(experienceRuleMatches(j('AI平台架构师总监', '经验不限'), 'le_3y'), false)
  assert.equal(experienceRuleMatches(j('随便什么岗', '3-5年'), ''), true)
})

test('store listJobs experienceRule works and matches frontend jobMatchesPanelFilters 1:1', () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    store.upsertJobs([
      { platform: '51job', externalId: '1', title: 'AI实习岗', city: '上海', workYear: '无需经验', degree: '本科', jdText: 'java' },
      { platform: 'liepin', externalId: '2', title: '后端开发', city: '北京', workYear: '1-3年', degree: '本科', jdText: 'java' },
      { platform: 'zhilian', externalId: '3', title: 'AI平台架构师', city: '深圳', workYear: '经验不限', degree: '本科', jdText: 'java' },
      { platform: 'jobicy', externalId: '4', title: 'Backend Engineer', city: 'Remote', workYear: '', degree: '', jdText: 'python' },
    ], { profile: {} })
    const le1 = store.listJobs({ status: 'new', experienceRule: 'le_1y' })
    assert.deepEqual(le1.map(x => x.title), ['AI实习岗'])

    const jobs = store.listJobs({ status: 'new' })
    for (const rule of ['', ...EXPERIENCE_RULES.map(r => r.value)]) {
      const be = jobs.filter(j => jobMatchesListFilters(j, { experienceRule: rule })).map(j => j.id).sort()
      const fe = jobs.filter(j => jobMatchesPanelFilters(j, { experienceRule: rule })).map(j => j.id).sort()
      assert.deepEqual(fe, be, `frontend and backend must agree on rule ${rule || 'all'}`)
    }
  } finally { store.close() }
})
