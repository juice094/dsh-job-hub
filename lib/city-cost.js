// Reference cost-of-living estimates for city value-for-money scoring.
// 2025–2026 calibrated baseline: 整租一居（普通打工人可及）+ 不含房租的日常开销；消费指数上海≈100（允许口径校准微调，不强制按纯比例覆盖）。
// IMPORTANT: editable reference estimates, NOT official statistics.

export const DEFAULT_CITY_COSTS = [
  { city: '上海', rentYuan: 3350, livingYuan: 3000, index: 100, tier: '一线', note: '整租一居租金取自2026年打工人整租口径；日常开销沿用基准' },
  { city: '北京', rentYuan: 3550, livingYuan: 2900, index: 99, tier: '一线', note: '整租一居3550元；综合上海指数体系与租金后略调高至99' },
  { city: '深圳', rentYuan: 3150, livingYuan: 2800, index: 94, tier: '一线', note: '整租一居3150元；略低于京沪，与租金排序一致' },
  { city: '广州', rentYuan: 1950, livingYuan: 2500, index: 82, tier: '一线', note: '整租一居1950元，一线中显著更低；总成本明显低于深杭' },
  { city: '杭州', rentYuan: 3000, livingYuan: 2500, index: 87, tier: '新一线', note: '整租一居3000元；在打工人租金口径与广义消费口径之间折中' },
  { city: '南京', rentYuan: 2400, livingYuan: 2300, index: 77, tier: '新一线', note: '整租一居2400元' },
  { city: '苏州', rentYuan: 2400, livingYuan: 2200, index: 76, tier: '新一线', note: '整租一居2400元；日常开销略低于南京' },
  { city: '成都', rentYuan: 1900, livingYuan: 2000, index: 66, tier: '新一线', note: '整租一居1900元；与外部综合指数约65吻合' },
  { city: '武汉', rentYuan: 1800, livingYuan: 2000, index: 64, tier: '新一线', note: '整租一居1800元' },
  { city: '西安', rentYuan: 1700, livingYuan: 1950, index: 62, tier: '新一线', note: '整租一居1700元' },
  { city: '重庆', rentYuan: 1700, livingYuan: 1900, index: 60, tier: '新一线', note: '整租一居1700元；日常开销略低于西安' },
  { city: '长沙', rentYuan: 1800, livingYuan: 1900, index: 62, tier: '新一线', note: '整租一居1800元；总成本与西安、重庆接近' },
  { city: '厦门', rentYuan: 2300, livingYuan: 2300, index: 75, tier: '二线', note: '整租一居2300元；旅游城市物价偏高，日常开销不低于南京' },
  { city: '合肥', rentYuan: 1700, livingYuan: 1900, index: 60, tier: '新一线', note: '整租一居1700元' },
  { city: '青岛', rentYuan: 1800, livingYuan: 2000, index: 64, tier: '新一线', note: '整租一居1800元' },
  { city: '天津', rentYuan: 2100, livingYuan: 2000, index: 69, tier: '二线', note: '整租一居2100元' },
  { city: '宁波', rentYuan: 2000, livingYuan: 2100, index: 69, tier: '二线', note: '整租一居2000元；日常开销参考浙江城市水平' },
  { city: '佛山', rentYuan: 1700, livingYuan: 1950, index: 61, tier: '二线', note: '整租一居1700元' },
  { city: '东莞', rentYuan: 1900, livingYuan: 1950, index: 65, tier: '新一线', note: '整租一居1900元' },
  { city: '福州', rentYuan: 1550, livingYuan: 2000, index: 59, tier: '二线', note: '2026年福州一室租金约1500—1550元/月，核心片区偏高' },
  { city: '郑州', rentYuan: 1600, livingYuan: 1850, index: 58, tier: '新一线', note: '整租一居1600元' },
  { city: '济南', rentYuan: 1700, livingYuan: 1900, index: 60, tier: '二线', note: '整租一居1700元' },
  { city: '大连', rentYuan: 1800, livingYuan: 1950, index: 63, tier: '二线', note: '泊寓等整租一居约1460—1600元/月，取市场中等水平1800元估算' },
  { city: '沈阳', rentYuan: 1400, livingYuan: 1800, index: 54, tier: '二线', note: '整租一居1400元' },
  { city: '无锡', rentYuan: 1900, livingYuan: 2000, index: 65, tier: '二线', note: '整租一居1900元' },
]

const FALLBACK_CITY = { city: '通用基准', rentYuan: 2800, livingYuan: 2300, index: 75, tier: '参考基准', note: '未匹配城市时的保守参考基准' }

export function mergeCityTable(overrides = {}) {
  const table = new Map(DEFAULT_CITY_COSTS.map(c => [c.city, { ...c }]))
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    for (const [name, patch] of Object.entries(overrides).slice(0, 200)) {
      const key = String(name).trim().slice(0, 30)
      if (!key || !patch || typeof patch !== 'object') continue
      const prev = table.get(key) || { city: key, rentYuan: 2500, livingYuan: 2000, index: 65, tier: '自定义', note: '' }
      const num = (v, d, min, max) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : d)
      table.set(key, {
        city: key,
        rentYuan: Math.round(num(patch.rentYuan, prev.rentYuan, 0, 100000)),
        livingYuan: Math.round(num(patch.livingYuan, prev.livingYuan, 0, 100000)),
        index: num(patch.index, prev.index, 10, 300),
        tier: String(patch.tier ?? prev.tier).slice(0, 20),
        note: String(patch.note ?? prev.note ?? '').slice(0, 300),
      })
    }
  }
  return [...table.values()]
}

export function findCityCost(cityText = '', table) {
  const raw = String(cityText ?? '').replace(/·.*$/, '').replace(/市$/g, '').trim()
  if (!raw) return FALLBACK_CITY
  const match = table.find(c => raw === c.city) || table.find(c => raw.includes(c.city))
  return match || FALLBACK_CITY
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

export function cityEconomics(job, cityTable) {
  const cost = findCityCost(job.city, cityTable)
  const payMin = Number(job.payMin ?? NaN)
  const payMax = Number(job.payMax ?? NaN)
  const hasPay = Number.isFinite(payMin) && Number.isFinite(payMax)
  const months = Number(job.months) || 12
  const annualMinWan = hasPay ? Number(((payMin * months) / 10).toFixed(1)) : null
  const annualMaxWan = hasPay ? Number(((payMax * months) / 10).toFixed(1)) : null
  const monthlyAvgK = hasPay ? ((payMin + payMax) / 2 * months) / 12 : null
  const monthlyCostYuan = cost.rentYuan + cost.livingYuan
  const monthlyCostK = monthlyCostYuan / 1000
  const surplusK = monthlyAvgK !== null ? Number((monthlyAvgK - monthlyCostK).toFixed(1)) : null
  const surplusRatio = surplusK !== null && monthlyAvgK > 0 ? Number((surplusK / monthlyAvgK).toFixed(2)) : null

  const surplusScore = surplusK !== null ? clamp(surplusK * 5, 0, 60) : 35
  const ratioScore = surplusRatio !== null ? clamp(surplusRatio * 40, 0, 40) : 20
  const cityScore = Math.round(clamp(surplusScore + ratioScore, 0, 100))

  return {
    matchedCity: cost.city,
    tier: cost.tier,
    rentYuan: cost.rentYuan,
    livingYuan: cost.livingYuan,
    monthlyCostYuan,
    costIndex: cost.index,
    annualMinWan,
    annualMaxWan,
    monthlyAvgK: monthlyAvgK !== null ? Number(monthlyAvgK.toFixed(1)) : null,
    surplusK,
    surplusRatio,
    cityScore,
  }
}

// --- CSV export / import (shared by browser download/preview and Host route) ---

export const CITY_COST_CSV_HEADERS = ['城市', '一居月租参考(元)', '日常开销参考(元)', '消费指数', '说明']

function csvCell(value) {
  const s = String(value ?? '')
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function exportCityCostCsv(rows = []) {
  const lines = [CITY_COST_CSV_HEADERS.map(csvCell).join(',')]
  for (const r of Array.isArray(rows) ? rows : []) {
    lines.push([r.city, r.rentYuan, r.livingYuan, r.index, r.note || ''].map(csvCell).join(','))
  }
  // UTF-8 BOM so Excel on Windows opens Chinese cleanly
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

function parseCsvMatrix(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else inQuotes = false
      } else field += ch
      continue
    }
    if (ch === '"') { inQuotes = true; continue }
    if (ch === ',') { row.push(field); field = ''; continue }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      rows.push(row); row = []
      continue
    }
    field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.filter(r => r.some(c => String(c).trim() !== ''))
}

export function normalizeCityCostRow(raw = {}) {
  const city = String(raw.city ?? '').trim().replace(/\*/g, '').slice(0, 30)
  if (!city) return { error: '城市名不能为空' }
  const numClean = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,，¥元\s]/g, '')))
  const rent = numClean(raw.rentYuan)
  const living = numClean(raw.livingYuan)
  const index = numClean(raw.index)
  if (!Number.isFinite(rent) || rent < 0 || rent > 100000) return { error: `一居月租「${raw.rentYuan}」无效（需 0–100000 数字）` }
  if (!Number.isFinite(living) || living < 0 || living > 100000) return { error: `日常开销「${raw.livingYuan}」无效（需 0–100000 数字）` }
  if (!Number.isFinite(index) || index < 10 || index > 300) return { error: `消费指数「${raw.index}」无效（需 10–300 数字）` }
  const row = { city, rentYuan: Math.round(rent), livingYuan: Math.round(living), index, note: String(raw.note ?? '').trim().slice(0, 300) }
  if (raw.tier !== undefined && String(raw.tier).trim()) row.tier = String(raw.tier).trim().slice(0, 20)
  return { row }
}

export function parseCityCostCsv(text = '') {
  const clean = String(text || '').replace(/^\uFEFF/, '')
  if (!clean.trim()) throw new Error('CSV 内容为空')
  const matrix = parseCsvMatrix(clean)
  if (matrix.length < 2) throw new Error('CSV 至少需要表头与一行数据')
  const headers = matrix[0].map(h => String(h).trim())
  const findCol = re => headers.findIndex(h => re.test(h))
  const cCity = findCol(/^城市$|^城市名$/)
  const cRent = findCol(/月租|租金/)
  const cLiving = findCol(/日常开销|生活开销/)
  const cIndex = findCol(/消费指数|^指数$/)
  const cNote = findCol(/说明|依据|备注/)
  const cTier = findCol(/城市等级|线级|tier/i)
  if (cCity < 0 || cRent < 0 || cLiving < 0 || cIndex < 0) {
    throw new Error('CSV 表头需包含：城市、一居月租参考(元)、日常开销参考(元)、消费指数')
  }
  const rows = []
  const errors = []
  if (matrix.length - 1 > 200) errors.push(`数据行超过单次 200 城上限，第 201 行之后的 ${matrix.length - 201} 行已忽略`)
  matrix.slice(1, 201).forEach((cells, idx) => {
    const cell = i => (i >= 0 ? cells[i] : undefined)
    const { row, error } = normalizeCityCostRow({
      city: cell(cCity),
      rentYuan: cell(cRent),
      livingYuan: cell(cLiving),
      index: cell(cIndex),
      note: cell(cNote) ?? '',
      ...(cTier >= 0 ? { tier: cell(cTier) } : {}),
    })
    if (error) errors.push(`第 ${idx + 2} 行（${String(cell(cCity) || '?').slice(0, 15)}）：${error}`)
    else rows.push(row)
  })
  return { rows, errors }
}

export function cityRowsToOverrides(rows = []) {
  const overrides = {}
  for (const raw of Array.isArray(rows) ? rows : []) {
    const { row } = normalizeCityCostRow(raw)
    if (!row) continue
    overrides[row.city] = { rentYuan: row.rentYuan, livingYuan: row.livingYuan, index: row.index, note: row.note || '', ...(row.tier ? { tier: row.tier } : {}) }
  }
  return overrides
}
