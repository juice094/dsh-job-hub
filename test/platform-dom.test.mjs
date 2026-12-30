import test from 'node:test'
import assert from 'node:assert/strict'
import { parseDomResult, buildDomScript, buildHostUrl } from '../collector/platforms.js'
import { filterMonitorItems } from '../collector/browser.js'
import { catalogMeta } from '../collector/platforms.js'

test('yingjiesheng platform registered in catalog and maps leaf fields cleanly', () => {
  assert.ok(catalogMeta().some(c => c.kind === 'yingjiesheng'))
  assert.equal(buildHostUrl('yingjiesheng', { keyword: 'AI Agent', cityCode: '020000' }), 'https://q.yingjiesheng.com/jobs/search/?jobarea=020000&keyword=AI%20Agent')
  const r = parseDomResult('yingjiesheng', JSON.stringify({
    state: 'ready',
    cards: [{ title: 'AI Agent开发工程师（26年应届生）', salary: '1-2万', company: '立邦投资', city: '上海', href: 'https://q.yingjiesheng.com/jobdetail/172037288.html', degree: '本科', workYear: '无需经验', tags: ['人工智能'], jdText: '上海 无需经验 本科 人工智能' }],
  }))
  assert.equal(r.state, 'ready')
  assert.equal(r.items[0].platform, 'yingjiesheng')
  assert.equal(r.items[0].externalId, '172037288')
  assert.equal(r.items[0].url, 'https://q.yingjiesheng.com/jobdetail/172037288.html')
  assert.deepEqual(r.items[0].tags.slice(0, 2), ['本科', '无需经验'])
})

test('zhilian switches to DOM SSR monitor reading rich positionList fields', () => {
  const url = buildHostUrl('zhilian', { keyword: 'AI Agent', cityCode: '538' })
  assert.equal(url, 'https://www.zhaopin.com/jobs/?jl=538&kw=AI%20Agent')
  assert.ok(buildDomScript('zhilian').includes('__INITIAL_STATE__'))

  const r = parseDomResult('zhilian', JSON.stringify({
    state: 'ready',
    cards: [{
      title: 'AI应用工程师', salary: '1.8-2.5万', company: '上海皓元医药股份有限公司', city: '上海',
      href: 'https://www.zhaopin.com/jobdetail/CC365329130J40899867001.htm', externalId: 'CC365329130J40899867001',
      jdText: '精通 Java，熟悉大模型应用开发', tags: ['大模型', '实习'], degree: '本科', workYear: '经验不限',
      publishTime: '2026-12-30 15:28:23', hrActive: '今日回复15次', workType: '实习',
    }],
  }))
  assert.equal(r.state, 'ready')
  const j = r.items[0]
  assert.equal(j.platform, 'zhilian')
  assert.equal(j.externalId, 'CC365329130J40899867001')
  assert.equal(j.salary, '1.8-2.5万')
  assert.equal(j.degree, '本科')
  assert.equal(j.workYear, '经验不限')
  assert.equal(j.workType, '实习')
  assert.equal(j.hrActive, '今日回复15次')
  assert.equal(j.publishTime, '2026-12-30 15:28:23')
  assert.ok(j.jdText.includes('精通 Java'))
})

test('liepin cards produce canonical URL, clean salary tags and degree/workYear filters', () => {
  const r = parseDomResult('liepin', JSON.stringify({
    state: 'ready',
    cards: [
      { title: 'Agent开发工程师', salary: '30-40k·14薪', company: '华住', city: '上海-嘉定区', href: 'https://www.liepin.com/job/1986412045.shtml?pgRef=abc', degree: '本科', workYear: '5年以上' },
      { title: 'AI实习工程师', salary: '300元/天', company: '乙公司', city: '上海', href: 'https://www.liepin.com/a/82163225.shtml?trace=x', degree: '本科', workYear: '无需经验' },
    ],
  }))
  assert.equal(r.state, 'ready')
  assert.equal(r.items[0].externalId, '1986412045')
  assert.equal(r.items[0].url, 'https://www.liepin.com/job/1986412045.shtml')
  assert.equal(r.items[0].degree, '本科')
  assert.ok(r.items[0].tags.includes('5年以上'))
  assert.equal(r.items[1].externalId, '82163225', '/a/ liepin URLs must also extract externalId')

  const kept = filterMonitorItems(r.items, { degreeAllow: '^本科$', workYearAllow: '无需经验' })
  assert.deepEqual(kept.map(x => x.title), ['AI实习工程师'])
})
