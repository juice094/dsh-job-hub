// Pure client-side filter & monitor preset helpers (no JSX, unit-testable in Node).
import { experienceRuleMatches, EXPERIENCE_RULES } from '../../lib/experience-rule.js'
export { experienceRuleMatches, EXPERIENCE_RULES }

export const HOT5_CITY_CODE = '010000,020000,040000,080200,030200'
export const HOT5_CITY_LABEL = '热门5城(北上深杭广)'
export const HOT5_CITY_TEXT = '北京,上海,深圳,杭州,广州'

export function monitorPresetSpec(kind, preset) {
  if (kind === 'job51') {
    if (preset === 'intern') {
      return { extraParams: { jobType: '03', degree: '04' }, degreeAllow: '^本科$', workYearAllow: '无需经验|在校|应届' }
    }
    if (preset === 'campus') {
      return { extraParams: { workYear: '01', degree: '04' }, degreeAllow: '^本科$', workYearAllow: '在校生/应届生|无需经验' }
    }
  }
  if (kind === 'yingjiesheng' && (preset === 'campus' || preset === 'intern')) {
    return { extraParams: {}, degreeAllow: '^本科$', workYearAllow: '无需经验|经验不限|在校|应届' }
  }
  if (kind === 'zhilian' && (preset === 'campus' || preset === 'intern')) {
    // Native URL filters verified: el=4 本科, we=-1 经验不限
    return { extraParams: { el: '4', we: '-1' }, degreeAllow: '^本科$', workYearAllow: '经验不限|无需经验', workTypeAllow: preset === 'intern' ? '实习' : '' }
  }
  if (kind === 'liepin' && (preset === 'campus' || preset === 'intern')) {
    // Native URL filter verified: workYearCode=2 实习生 / 1 应届生
    return { extraParams: { workYearCode: preset === 'intern' ? '2' : '1' }, degreeAllow: '^本科$', workYearAllow: '', workTypeAllow: '' }
  }
  if (kind === 'boss' && preset === 'intern') {
    // Verified in docs/platform-chains.md: Boss 实习 jobType=1902, 本科 degree=203
    return { extraParams: { jobType: '1902', degree: '203' }, degreeAllow: '', workYearAllow: '' }
  }
  return { extraParams: {}, degreeAllow: '', workYearAllow: '' }
}

export function describeMonitorFilters(m = {}) {
  const labels = []
  const add = (x) => { if (x && !labels.includes(x)) labels.push(x) }
  const ep = m.extraParams || {}
  if (ep.jobType === '03' || ep.jobType === '1902' || ep.workYearCode === '2') add('实习')
  if (ep.workYear === '01' || ep.workYearCode === '1') add('在校/应届')
  if (ep.we === '-1') add('经验不限')
  if (ep.degree === '04' || ep.degree === '203' || ep.el === '4') add('本科')
  else if (m.degreeAllow) add(m.degreeAllow === '^本科$' ? '本科' : `学历:${m.degreeAllow}`)
  if (m.workYearAllow) add('年限兜底')
  if (m.workTypeAllow && !labels.includes(m.workTypeAllow)) add(`性质:${m.workTypeAllow}`)
  if (Number(m.maxPublishAgeDays) > 0) add(`近${m.maxPublishAgeDays}天发布`)
  return labels.length ? labels : ['不限经验/学历']
}

// Cache lowercased search haystack per job content so 8s polling & typing don't rebuild large JD strings.
const haystackCache = new Map()
export function jobSearchHaystack(job) {
  const key = `${job.id}|${job.contentHash || job.updateTime || ''}`
  let hit = haystackCache.get(key)
  if (!hit) {
    hit = `${job.title || ''} ${job.company || ''} ${job.city || ''} ${job.jdText || ''}`.toLowerCase()
    if (haystackCache.size >= 2000) haystackCache.delete(haystackCache.keys().next().value)
    haystackCache.set(key, hit)
  }
  return hit
}

export function _clearHaystackCacheForTest() {
  haystackCache.clear()
}

// trackFilter: 'all' = all stages (default); '' = untracked only; other = exact trackStatus.
export function jobMatchesTrackFilter(job, trackFilter) {
  if (trackFilter === 'all' || trackFilter === undefined || trackFilter === null) return true
  return String(job.trackStatus || '') === String(trackFilter)
}

// Strip trailing work-year digits glued onto salary strings (e.g. "55-85k·15薪5" -> "55-85k·15薪", "30-45k3" -> "30-45k").
export function cleanSalaryText(salary) {
  const s = String(salary || '').trim()
  if (!s) return ''
  return s
    .replace(/(薪)\s*\d{1,2}$/, '$1')
    .replace(/([kK万千])(\d{1,2})$/, '$1')
    .trim()
}

// Unified short salary label across workbench, compare, and recommend cards.
export function jobSalaryText(job = {}) {
  const cleaned = cleanSalaryText(job.salary)
  if (cleaned) return cleaned
  if (job.payMin !== null && job.payMin !== undefined && job.payMax !== null && job.payMax !== undefined) {
    return `${job.payMin}-${job.payMax}k`
  }
  return ''
}

// Inbox thread platform keys may be 'job51' or legacy '51job' for the same platform.
export function normalizeInboxPlatform(p) {
  return p === '51job' ? 'job51' : String(p || '')
}

export function inboxPlatformMatches(threadPlatform, filterPlatform) {
  if (!filterPlatform) return true
  return normalizeInboxPlatform(threadPlatform) === normalizeInboxPlatform(filterPlatform)
}

// Keys rendered inside the collapsible "more filters" panel (for collapsed badge count).
export const MORE_FILTER_CHIP_KEYS = new Set(['platformFilter', 'cityFilter', 'experienceRule', 'degreeFilter', 'maxPublishDays', 'activeHrOnly', 'hasFullJd', 'showArchived'])

export function buildActiveFilterChips(state = {}, meta = {}) {
  const chips = []
  const push = (key, label) => { if (label) chips.push({ key, label: String(label) }) }
  if (state.favOnly) push('favOnly', '仅收藏')
  if (state.trackFilter !== undefined && state.trackFilter !== null && state.trackFilter !== 'all') {
    const tLabel = state.trackFilter === '' ? '未登记' : (meta.trackLabel ? meta.trackLabel(state.trackFilter) : state.trackFilter)
    push('trackFilter', `阶段：${tLabel}`)
  }
  if (state.platformFilter) {
    push('platformFilter', `平台：${meta.platformLabel ? meta.platformLabel(state.platformFilter) : state.platformFilter}`)
  }
  if (state.cityFilter) push('cityFilter', `城市：${state.cityFilter}`)
  if (state.experienceRule) {
    push('experienceRule', meta.experienceLabel ? meta.experienceLabel(state.experienceRule) : state.experienceRule)
  }
  if (state.degreeFilter) push('degreeFilter', `学历：${String(state.degreeFilter).replace(/,/g, '/')}`)
  if (state.maxPublishDays) push('maxPublishDays', `近${state.maxPublishDays}天发布`)
  if (state.activeHrOnly) push('activeHrOnly', 'HR活跃')
  if (state.hasFullJd) push('hasFullJd', '有完整JD')
  if (state.showArchived) push('showArchived', '含归档')
  return chips
}

// Mirror backend store.jobMatchesListFilters semantics for instant client-side workbench filtering.
export function jobMatchesPanelFilters(job, { cityFilter = '', campusOnly = false, experienceRule = '', degrees = [], maxPublishDays = 0, activeHrOnly = false } = {}) {
  const cities = String(cityFilter || '').split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean)
  if (cities.length && !cities.some(c => String(job.city || '').includes(c))) return false
  const tags = Array.isArray(job.tags) ? job.tags.map(String) : []
  if (!experienceRuleMatches(job, experienceRule || (campusOnly ? 'le_1y' : ''))) return false
  if (Array.isArray(degrees) && degrees.length) {
    const degTag = job.degree || tags.find(t => /^(本科|硕士|博士|大专|学历不限)$/.test(t.trim())) || ''
    if (degTag && !degrees.includes(degTag)) return false
  }
  const days = Number(maxPublishDays) || 0
  if (days > 0 && job.publishTs > 0 && Date.now() - job.publishTs > days * 86400000) return false
  if (activeHrOnly && !/活跃|在线|分钟前|小时前|今日回复|回复率高|1天内处理/.test(String(job.hrActive || ''))) return false
  return true
}
