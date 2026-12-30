// Shared work-experience filter rules (single source of truth for Node store/API and browser panel).

export const EXPERIENCE_RULES = [
  { value: 'le_1y', label: '应届友好（实习/应届/经验不限/1年内）' },
  { value: 'intern', label: '仅实习岗' },
  { value: 'fresh', label: '仅在校/应届生' },
  { value: 'no_exp', label: '仅无需经验/经验不限' },
  { value: 'le_3y', label: '放宽至 1–3 年以内经验' },
]

// Parse varied platform workYear strings into normalized kind + numeric bounds.
export function parseExperienceInfo(workYear = '', tags = []) {
  const list = Array.isArray(tags) ? tags.map(String) : []
  const raw = String(workYear || '').trim() || list.find(t => /无需经验|经验不限|在校|应届|年|^实习$/.test(t)) || ''
  if (/无需经验|经验不限|无经验/.test(raw)) return { raw, kind: 'none', minYears: 0, maxYears: 0 }
  if (/在校|应届/.test(raw)) return { raw, kind: 'fresh', minYears: 0, maxYears: 0 }
  if (raw === '实习' || list.includes('实习')) return { raw, kind: 'intern', minYears: 0, maxYears: 0 }
  const rangeM = raw.match(/(\d+)\s*[-~—–]\s*(\d+)\s*年/)
  if (rangeM) return { raw, kind: 'range', minYears: Number(rangeM[1]), maxYears: Number(rangeM[2]) }
  const atLeastM = raw.match(/(\d+)\s*年(?:以上|及以上)/)
  if (atLeastM) return { raw, kind: 'at_least', minYears: Number(atLeastM[1]), maxYears: 99 }
  const underM = raw.match(/(\d+)\s*年(?:以下|以内)?/)
  if (underM) return { raw, kind: 'range', minYears: 0, maxYears: Number(underM[1]) }
  return { raw, kind: 'unknown', minYears: null, maxYears: null }
}

const SENIOR_TITLE_RE = /总监|架构师|负责人|合伙人|专家|资深|Staff\b|Senior\b|Principal\b/i

export function experienceRuleMatches(job, rule = '') {
  if (!rule || rule === 'any') return true
  const tags = Array.isArray(job?.tags) ? job.tags.map(String) : []
  const title = String(job?.title || '')
  const wyText = String(job?.workYear || '')
  const tagHay = `${wyText} ${tags.join(' ')}`
  const info = parseExperienceInfo(wyText, tags)

  if (rule === 'intern') {
    return info.kind === 'intern' || /实习|\bintern(?:ship)?\b/i.test(`${tagHay} ${title}`)
  }
  if (rule === 'fresh') {
    return /在校|应届/.test(tagHay) || /应届/.test(title)
  }
  if (rule === 'no_exp') {
    return info.kind === 'none'
  }
  if (rule === 'le_1y' || rule === 'le_3y') {
    if (SENIOR_TITLE_RE.test(title)) return false
    if (info.kind === 'none' || info.kind === 'fresh' || info.kind === 'intern') return true
    const limit = rule === 'le_1y' ? 1 : 3
    return info.kind === 'range' && info.maxYears !== null && info.maxYears <= limit
  }
  // Unknown rule name: fail open (do not silently hide all jobs on typo).
  return true
}
