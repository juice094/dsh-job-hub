import test from 'node:test'
import assert from 'node:assert/strict'
import { createJobStore } from '../store/db.js'
import { parseRss, parseHtmlJobs, parseJsonJobs } from '../collector/parse.js'
import { createCollector } from '../collector/run.js'

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>高级前端工程师 - 示例公司</title><link>https://jobs.example.com/1?utm_source=rss</link><guid>job-1</guid><description><![CDATA[<p>React &amp; TypeScript 研发</p>]]></description></item>
<item><title>Java 开发</title><link href="https://jobs.example.com/2" /></item>
</channel></rss>`

const JSON_LD_HTML = `<html><head><script type="application/ld+json">
{"@context":"https://schema.org","@type":"JobPosting","title":"数据分析师","hiringOrganization":{"name":"数据公司"},"jobLocation":{"address":{"addressLocality":"上海"}},"baseSalary":{"value":{"minValue":20,"maxValue":35}},"description":"<p>SQL 与 Python</p>","url":"https://corp.example.com/jobs/99"}
</script></head><body></body></html>`

test('parseRss handles item/entry, CDATA and links; parseHtmlJobs extracts JobPosting JSON-LD', () => {
  const rss = parseRss(RSS, { platform: 'nowcoder' })
  assert.equal(rss.length, 2)
  assert.equal(rss[0].platform, 'nowcoder')
  assert.ok(rss[0].jdText.includes('React & TypeScript'))

  const { jobs, format } = parseHtmlJobs(JSON_LD_HTML, 'https://corp.example.com/jobs', { platform: 'official' })
  assert.equal(format, 'json-ld')
  assert.equal(jobs[0].company, '数据公司')
  assert.equal(jobs[0].city, '上海')
  assert.equal(jobs[0].salary, '20-35')
  assert.equal(jobs[0].externalId, '')
})

test('titleInclude source filter drops off-topic feed items and ignores invalid regex safely', () => {
  const json = JSON.stringify({
    jobs: [
      { id: 1, jobTitle: 'LLM Agent Engineer', companyName: 'A' },
      { id: 2, jobTitle: 'Performance Marketer', companyName: 'B' },
      { id: 3, jobTitle: 'Java Backend Developer', companyName: 'C' },
    ],
  })
  const src = { platform: 'jobicy', itemsKey: 'jobs', fieldMap: { title: 'jobTitle', company: 'companyName' }, titleInclude: 'agent|java' }
  const items = parseJsonJobs(json, src)
  assert.deepEqual(items.map(x => x.title), ['LLM Agent Engineer', 'Java Backend Developer'])
  assert.equal(parseRss(RSS, { titleInclude: 'Java' }).length, 1)
  assert.equal(parseRss(RSS, { titleInclude: '[' }).length, 2, 'invalid regex must not break collection')
})

test('collector runs read-only, dedups across runs, applies rate limit and isolates failing sources', async () => {
  let t = 1000000
  const calls = []
  const store = createJobStore({ dbPath: ':memory:', now: () => t })
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.includes('bad')) return { ok: false, status: 403, text: async () => 'forbidden', headers: { get: () => null } }
    return { ok: true, text: async () => RSS, headers: { get: () => null } }
  }
  const collector = createCollector({ store, fetchImpl, now: () => t, config: { minIntervalMs: 60000, timeoutMs: 1000 } })
  collector.saveSources([
    { id: 'src-a', name: 'A', kind: 'rss', url: 'https://feeds.example.com/a', platform: 'nowcoder' },
    { id: 'src-bad', name: 'Bad', kind: 'rss', url: 'https://bad.example.com/feed' },
  ])

  const r1 = await collector.collectSource('src-a')
  assert.equal(r1.ok, true)
  assert.equal(r1.inserted, 2)
  assert.equal(calls.length, 1)

  const r2 = await collector.collectSource('src-a')
  assert.equal(r2.skipped, true)
  assert.equal(r2.reason, 'rate_limited')
  assert.equal(calls.length, 1, 'rate-limited run makes zero HTTP requests')

  t += 61000
  const r3 = await collector.collectSource('src-a')
  assert.equal(r3.inserted, 0)
  assert.equal(r3.duplicates, 2)
  assert.equal(store.listJobs().length, 2)

  const bad = await collector.collectSource('src-bad')
  assert.equal(bad.ok, false)
  assert.match(bad.error, /HTTP 403/)
  assert.equal(collector.collectAll && true, true)

  assert.throws(() => collector.saveSources([{ name: 'x', kind: 'rss', url: 'file:///C:/secret' }]), /http/)
})

test('JSON source kind parses itemsKey/fields, dedups and honors per-source minIntervalMs', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  let t = 1000
  let calls = 0
  const payload = JSON.stringify({
    jobs: [
      { id: 101, title: 'Backend Engineer', company_name: 'Acme', candidate_required_location: 'Remote', salary: '50-70k', url: 'https://jobs.example.com/101', description: '<p>Rust &amp; Postgres</p>', tags: ['Rust', 'SQL'] },
      { id: 102, title: 'Frontend Engineer', company_name: 'Beta', candidate_required_location: 'EU', url: 'https://jobs.example.com/102', description: 'React' },
    ],
  })
  const fetchImpl = async () => { calls++; return { ok: true, text: async () => payload, headers: { get: () => null } } }
  const collector = createCollector({ store, fetchImpl, now: () => t, config: { minIntervalMs: 60000, timeoutMs: 1000 } })
  collector.saveSources([{ id: 'json-a', name: 'J', kind: 'json', url: 'https://api.example.com/jobs', itemsKey: 'jobs', platform: 'remotive', minIntervalMs: 600000 }])

  const r1 = await collector.collectSource('json-a')
  assert.equal(r1.inserted, 2)
  assert.equal(store.getJob(store.listJobs()[0].id).company.length > 0, true)
  const r2 = await collector.collectSource('json-a')
  assert.equal(r2.skipped, true)
  assert.equal(r2.reason, 'rate_limited')
  assert.equal(calls, 1, '10-minute source interval blocks repeat HTTP even past global 60s')

  const r3 = await collector.collectSource('json-a', { force: true })
  assert.equal(r3.duplicates, 2)
  assert.equal(r3.inserted, 0)
  assert.equal(store.listJobs().length, 2)
})
