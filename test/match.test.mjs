import test from 'node:test'
import assert from 'node:assert/strict'
import { scoreJob, draftGreeting, parseSalaryMinK } from '../lib/match.js'

const profile = {
  selfIntro: '2年前端经验，熟悉 React 与 TypeScript',
  keywords: ['前端', 'React', 'TypeScript'],
  cities: ['上海', '杭州'],
  salaryMinK: 15,
  excludeKeywords: ['招生'],
  excludeCompanies: ['外包黑名单公司'],
}

test('scoreJob ranks matching role above non-matching and excludes blacklist', () => {
  const good = scoreJob({ title: '前端工程师 React', company: 'A公司', city: '上海', salary: '20-30K', jdText: 'TypeScript 研发' }, profile)
  const irrelevant = scoreJob({ title: '销售代表', company: 'B公司', city: '北京', salary: '8-12K', jdText: '电话销售' }, profile)
  const excluded = scoreJob({ title: '前端课程顾问', company: 'C', city: '上海', salary: '20-30K', jdText: '招生转化' }, profile)
  const badCompany = scoreJob({ title: '前端工程师', company: '外包黑名单公司分部', city: '上海', salary: '20-30K' }, profile)
  assert.equal(excluded.excluded, true)
  assert.equal(excluded.score, 0)
  assert.equal(badCompany.excluded, true)
  assert.ok(good.score >= 60)
  assert.ok(good.score > irrelevant.score)
  assert.ok(good.reasons.length > 0)
})

test('parseSalaryMinK handles K ranges and yuan ranges', () => {
  assert.equal(parseSalaryMinK('15-25K'), 15)
  assert.equal(parseSalaryMinK('20k·14薪'), 20)
  assert.equal(parseSalaryMinK('15000-25000元/月'), 15)
  assert.equal(parseSalaryMinK('面议'), null)
})

test('draftGreeting uses selfIntro and stays bounded', () => {
  const text = draftGreeting({ title: '前端工程师', company: '示例公司' }, profile)
  assert.ok(text.includes('示例公司'))
  assert.ok(text.includes('2年前端经验'))
  assert.ok(text.length <= 180)
})
