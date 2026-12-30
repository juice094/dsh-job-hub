// Pure matching & greeting draft helpers (no I/O, offline deterministic).

export function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

export function parseSalaryMinK(salary) {
  const text = String(salary ?? '').trim()
  if (!text) return null
  const m = text.match(/(\d+(?:\.\d+)?)\s*[-~—–]\s*(\d+(?:\.\d+)?)\s*[kK千]/)
  if (m) return Number(m[1])
  const single = text.match(/(\d+(?:\.\d+)?)\s*[kK]/)
  if (single) return Number(single[1])
  const yuan = text.match(/(\d{4,6})\s*[-~]\s*\d{4,6}/)
  if (yuan) return Number(yuan[1]) / 1000
  return null
}

function asStringList(value) {
  if (!Array.isArray(value)) return []
  return value.map(v => String(v).trim()).filter(Boolean).slice(0, 100)
}

export function normalizeProfile(input = {}) {
  return {
    candidateName: String(input.candidateName ?? '').trim().slice(0, 40),
    selfIntro: String(input.selfIntro ?? '').trim().slice(0, 200),
    keywords: asStringList(input.keywords),
    cities: asStringList(input.cities),
    salaryMinK: Number.isFinite(Number(input.salaryMinK)) ? Number(input.salaryMinK) : 0,
    excludeKeywords: asStringList(input.excludeKeywords),
    excludeCompanies: asStringList(input.excludeCompanies),
  }
}

export function scoreJob(job, rawProfile = {}) {
  const profile = normalizeProfile(rawProfile)
  const title = String(job.title ?? '')
  const company = String(job.company ?? '')
  const city = String(job.city ?? '')
  const jd = String(job.jdText ?? '')
  const titleLower = title.toLowerCase()
  const jdLower = jd.toLowerCase()
  const haystack = `${titleLower}\n${company.toLowerCase()}\n${jdLower}`
  const reasons = []

  for (const kw of profile.excludeKeywords) {
    if (kw && haystack.includes(kw.toLowerCase())) {
      return { score: 0, excluded: true, reasons: [`命中排除词：${kw}`] }
    }
  }
  const companyLower = company.toLowerCase()
  for (const bad of profile.excludeCompanies) {
    if (bad && companyLower.includes(bad.toLowerCase())) {
      return { score: 0, excluded: true, reasons: [`命中排除公司：${bad}`] }
    }
  }

  let score = 10
  let kwPoints = 0
  for (const kw of profile.keywords) {
    const needle = kw.toLowerCase()
    if (!needle) continue
    if (titleLower.includes(needle)) {
      kwPoints += 20
      reasons.push(`标题命中「${kw}」+20`)
    } else if (jdLower.includes(needle)) {
      kwPoints += 8
      reasons.push(`描述命中「${kw}」+8`)
    }
  }
  score += Math.min(60, kwPoints)

  if (profile.cities.length > 0) {
    const cityHay = `${city} ${title}`.toLowerCase()
    const hit = profile.cities.find(c => cityHay.includes(c.toLowerCase()))
    if (hit) {
      score += 15
      reasons.push(`城市匹配「${hit}」+15`)
    } else {
      reasons.push('城市未匹配 +0')
    }
  }

  if (profile.salaryMinK > 0) {
    const minK = parseSalaryMinK(job.salary)
    if (minK !== null && minK >= profile.salaryMinK) {
      score += 15
      reasons.push(`薪资达标（${minK}K）+15`)
    } else if (minK !== null && minK < profile.salaryMinK) {
      score -= 10
      reasons.push(`薪资低于预期（${minK}K）-10`)
    }
  }

  if (reasons.length === 0) reasons.push('基础分（未配置筛选关键词）')
  return { score: clampInt(score, 0, 100, 10), excluded: false, reasons: reasons.slice(0, 12) }
}

export function draftGreeting(job, rawProfile = {}) {
  const profile = normalizeProfile(rawProfile)
  const title = String(job.title ?? '').trim() || '该岗位'
  const company = String(job.company ?? '').trim()
  const intro = profile.selfIntro
    ? `，${profile.selfIntro.replace(/[。.\s]+$/u, '')}`
    : '，关注并看好这个方向'
  const who = company ? `${company}的「${title}」` : `「${title}」`
  const text = `您好！我对贵司${who}很感兴趣${intro}。方便的话可以进一步沟通岗位细节吗？期待回复！`
  return text.length > 180 ? `${text.slice(0, 177)}…` : text
}
