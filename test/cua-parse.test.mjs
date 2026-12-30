import test from 'node:test'
import assert from 'node:assert/strict'
import { parseJobsAdaptive, isSalaryToken, filterSignatures } from '../lib/cua-parse.js'
import { scoreJob } from '../lib/match.js'
import { parseSalaryDetail } from '../lib/text-parse.js'

test('adaptive separator strategy handles permuted field order, company parentheses and 千 salary', () => {
  const lines = [
    '                    - [d] Document "职位列表" automationId="RootWebArea"',
    '                        - [t1] Text "Java开发工程师"',
    '                        - [t2] Text "1.4-1.8万"',
    '                        - [t3] Text "上海·徐汇区"',
    '                        - [t4] Text "5年及以上"',
    '                        - [t5] Text "本科"',
    '                        - [t6] Text "上海仪电智仪科技有限公司 计算机软件国企50-150人"',
    '                        - [b1] Button "去聊聊"',
    '                        - [b2] Button "投递"',
    '                        - [t7] Text "今日回复4次"',
    '                        - [t8] Text "2-3万·13薪"',
    '                        - [t9] Text "上海·虹口区"',
    '                        - [t10] Text "高级Java开发工程师"',
    '                        - [t11] Text "上海美爆智能科技有限公司 广告民营"',
    '                        - [b3] Button "聊一聊"',
    '                        - [t12] Text "java"',
    '                        - [t13] Text "8千-1.6万"',
    '                        - [t14] Text "中电科数字科技（集团）有限公司 计算机软件"',
    '                        - [b4] Text "去聊聊"',
  ]
  const r = parseJobsAdaptive(lines.join('\n'), { platform: '51job' })
  assert.ok(r.count >= 2, `expected >=2 jobs, got ${r.count}`)
  const j0 = r.jobs.find(j => j.title === 'Java开发工程师')
  assert.equal(j0.company, '上海仪电智仪科技有限公司')
  // Scrambled order row: title after salary/city, company with parentheses intact
  const j2 = r.jobs.find(j => j.title === '高级Java开发工程师')
  assert.ok(j2, 'scrambled title must be recognized by features')
  assert.equal(j2.salary, '2-3万·13薪')
  assert.equal(j2.city, '上海·虹口区')
})

test('adaptive links strategy prefers job URL hyperlinks and returns real job urls', () => {
  const uia = [
    '        - [d] Document "结果" automationId="RootWebArea"',
    '            - [g1] Group "card"',
    '                - [l1] Hyperlink "前端工程师" = "https://www.zhipin.com/job_detail/abc123.html?securityId=S1"',
    '                - [p1] Text "15-25K"',
    '                - [p2] Text "上海"',
    '                - [p3] Text "甲科技有限公司"',
    '            - [g2] Group "card2"',
    '                - [l2] Hyperlink "后端工程师" = "https://www.zhipin.com/job_detail/def456.html?securityId=S2"',
    '                - [p4] Text "20-30K"',
    '                - [p5] Text "北京"',
    '                - [p6] Text "乙集团有限公司"',
  ].join('\n')
  const r = parseJobsAdaptive(uia, { platform: 'boss' })
  assert.equal(r.strategy, 'links')
  assert.equal(r.count, 2)
  assert.ok(r.jobs[0].url.includes('abc123.html'))
  assert.equal(r.jobs[0].salary, '15-25K')
})

test('adaptive hierarchy strategy extracts cards without buttons or urls using indent subtrees', () => {
  const uia = [
    '        - [d] Document "岗位" automationId="RootWebArea"',
    '            - [c1] Group "job"',
    '                - [a1] Text "算法工程师"',
    '                - [a2] Text "2.5-4万"',
    '                - [a3] Text "杭州·西湖区"',
    '            - [c2] Group "job2"',
    '                - [b1] Text "数据分析师"',
    '                - [b2] Text "1.5-2.2万"',
    '                - [b3] Text "北京·海淀区"',
  ].join('\n')
  const r = parseJobsAdaptive(uia, { platform: 'nowcoder' })
  assert.equal(r.strategy, 'hierarchy')
  assert.equal(r.count, 2)
  assert.equal(r.jobs[0].title, '算法工程师')
  assert.equal(r.jobs[1].city, '北京·海淀区')
  assert.equal(isSalaryToken('5年及以上'), false)
  assert.equal(parseSalaryDetail('8千-1.6万').payMin, 8)
  assert.equal(parseSalaryDetail('8千-1.6万').payMax, 16)
})

test('title containing city name and spaces is never misclassified as city', () => {
  const uia = [
    '        - [d] Document "x" automationId="RootWebArea"',
    '            - [c1] Group "c1"',
    '                - [a1] Text "Java开发 上海线上面试 银行"',
    '                - [a2] Text "1.3-2万"',
    '                - [a3] Text "上海"',
    '                - [a4] Text "信雅达科技股份有限公司 计算机服务民营"',
    '            - [c2] Group "c2"',
    '                - [b1] Text "Java工程师"',
    '                - [b2] Text "1.2-2万"',
    '                - [b3] Text "上海·徐汇区"',
    '                - [b4] Text "另一软件有限公司"',
  ].join('\n')
  const r = parseJobsAdaptive(uia, { platform: '51job' })
  const j = r.jobs.find(x => x.title === 'Java开发 上海线上面试 银行')
  assert.ok(j, 'expected full title with spaces preserved: ' + JSON.stringify(r.jobs))
  assert.equal(j.city, '上海')
  assert.equal(j.company, '信雅达科技股份有限公司')
})

test('CUA cross-page signature cursor skips seen cards, and training-benefit jobs are not auto-archived', () => {
  const jobs = [
    { title: 'Java工程师', company: '甲公司', city: '上海', platform: '51job' },
    { title: 'Go工程师', company: '乙公司', city: '杭州', platform: '51job' },
  ]
  const page1 = filterSignatures(jobs, [], '51job')
  assert.equal(page1.jobs.length, 2)
  assert.equal(page1.skippedSeen, 0)
  const page2Mixed = [...jobs, { title: 'C++工程师', company: '丙公司', city: '北京', platform: '51job' }]
  const page2 = filterSignatures(page2Mixed, page1.signatures, '51job')
  assert.equal(page2.jobs.length, 1)
  assert.equal(page2.skippedSeen, 2, 'cross-page cursor filters already seen jobs before writing file')
  assert.equal(page2.jobs[0].title, 'C++工程师')

  const trainingBenefit = scoreJob({ title: 'Java开发工程师', company: '甲公司', city: '上海', jdText: 'java mysql 专业培训 五险一金' }, { keywords: ['java'], excludeKeywords: ['招生顾问', '课程销售'] })
  assert.equal(trainingBenefit.excluded, false, '专业培训 as employee welfare must not be excluded')
})
