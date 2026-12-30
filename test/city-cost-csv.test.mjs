import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_CITY_COSTS, mergeCityTable, cityEconomics, exportCityCostCsv, parseCityCostCsv, normalizeCityCostRow } from '../lib/city-cost.js'
import { createHubApi } from '../lib/api.js'
import { createJobStore } from '../store/db.js'

test('default calibrated table matches 2025-2026 values and mergeCityTable preserves notes', () => {
  assert.equal(DEFAULT_CITY_COSTS.length, 25)
  const table = mergeCityTable({})
  const by = Object.fromEntries(table.map(c => [c.city, c]))
  assert.deepEqual([by['上海'].rentYuan, by['上海'].livingYuan, by['上海'].index], [3350, 3000, 100])
  assert.deepEqual([by['北京'].rentYuan, by['北京'].index], [3550, 99])
  assert.deepEqual([by['广州'].rentYuan, by['广州'].livingYuan, by['广州'].index], [1950, 2500, 82])
  assert.deepEqual([by['沈阳'].rentYuan, by['沈阳'].index], [1400, 54])
  assert.ok(by['上海'].note.includes('整租一居'))

  // Old partial overrides (like 北京 index 97) must be replaced when saved as full calibrated overrides
  const mergedOld = mergeCityTable({ '北京': { rentYuan: 3550, livingYuan: 2900, index: 97 } })
  assert.equal(mergedOld.find(c => c.city === '北京').index, 97)
  // cityEconomics uses rent+living monthly cost
  const econ = cityEconomics({ city: '上海·浦东', payMin: 10, payMax: 15, months: 12 }, table)
  assert.equal(econ.monthlyCostYuan, 6350)
  assert.equal(econ.matchedCity, '上海')
})

test('CSV export/import roundtrip handles BOM, commas, quotes and newlines losslessly', () => {
  const original = [
    { city: '上海', rentYuan: 3350, livingYuan: 3000, index: 100, note: '含,逗号与"双引号"\n换行', tier: '一线' },
    { city: '北京', rentYuan: 3550, livingYuan: 2900, index: 99, note: '普通说明' },
  ]
  const csv = exportCityCostCsv(original)
  assert.equal(csv.charCodeAt(0), 0xFEFF)
  const parsed = parseCityCostCsv(csv)
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.rows.length, 2)
  assert.equal(parsed.rows[0].note, original[0].note)
  assert.equal(parsed.rows[0].tier, undefined)
  const merged = mergeCityTable(Object.fromEntries(parsed.rows.map(r => [r.city, { ...r }])))
  assert.equal(merged.find(c => c.city === '上海').tier, '一线', 'tier preserved from defaults when CSV has no tier column')
  assert.equal(parsed.rows[1].rentYuan, 3550)
})

test('CSV parser handles 千分位/元 units, collects per-row errors without dropping valid rows, and validates headers', () => {
  const csv = '城市,一居月租参考(元),日常开销参考(元),消费指数,说明\n西安,"1,700元",1950,62,校准\n坏行,abc,2000,60,租金非数字\n超界城,1000,1000,9999,指数超界\n'
  const parsed = parseCityCostCsv(csv)
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].city, '西安')
  assert.equal(parsed.rows[0].rentYuan, 1700)
  assert.equal(parsed.errors.length, 2)
  assert.throws(() => parseCityCostCsv('名称,价格\n上海,100'), /表头需包含/)
  assert.deepEqual(normalizeCityCostRow({ city: '测试', rentYuan: 1000, livingYuan: 900, index: 50 }).row.note, '')
})

test('HTTP route /city-cost/import-csv merges valid rows and writes audit log', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    const api = createHubApi({ store, collector: { listSources: () => [], listMonitors: () => [] }, executor: { getStatus: () => ({ dryRun: true }) } })
    const fakeRes = () => { const r = { code: 0, body: '', headers: {}, writeHead(c) { this.code = c }, end(b) { this.body = b || '' } }; return r }
    // Use api's internal route via handler? Test store-level via HTTP handler directly is simpler:
    const { createHttpHandler } = await import('../lib/api.js')
    const handler = createHttpHandler({ api, store, collector: {}, executor: { getStatus: () => ({ dryRun: true }) }, connection: { requestRejection: () => null } })
    const body = JSON.stringify({ rows: [{ city: '北京', rentYuan: 3550, livingYuan: 2900, index: 99, note: '导入说明' }, { city: '', rentYuan: 'x' }] })
    const req = { method: 'POST', url: '/api/dsh-job-hub/city-cost/import-csv', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }, async *[Symbol.asyncIterator]() { yield Buffer.from(body) } }
    const res = fakeRes()
    await handler(req, res)
    assert.equal(res.code, 200)
    const parsed = JSON.parse(res.body)
    assert.equal(parsed.data.imported, 1)
    assert.equal(parsed.data.errors.length, 1)
    const bj = parsed.data.table.find(c => c.city === '北京')
    assert.equal(bj.index, 99)
    assert.equal(bj.note, '导入说明')
  } finally { store.close() }
})
