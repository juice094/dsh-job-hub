// Skill checklist (item-level filter), multi-factor ranking and job decoration (pure).

import { cityEconomics } from './city-cost.js'
import { extractTech } from './text-parse.js'
import { buildProficiencyMatch } from './skill-level.js'

export const DEFAULT_RANK_WEIGHTS = { tech: 0.35, salary: 0.25, city: 0.2, hc: 0.1, deadline: 0.1 }

export const TRACK_STATUSES = [
  { value: '', label: '未登记' },
  { value: 'registered', label: '已登记' },
  { value: 'applied', label: '已投递' },
  { value: 'test', label: '笔试/测评' },
  { value: 'interview', label: '面试中' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: '未通过' },
  { value: 'closed', label: '已结束' },
]

export function normalizeWeights(raw = {}) {
  const out = {}
  let sum = 0
  for (const k of Object.keys(DEFAULT_RANK_WEIGHTS)) {
    const v = Number(raw?.[k])
    out[k] = Number.isFinite(v) && v >= 0 ? Math.min(1, v) : DEFAULT_RANK_WEIGHTS[k]
    sum += out[k]
  }
  if (sum <= 0) return { ...DEFAULT_RANK_WEIGHTS }
  for (const k of Object.keys(out)) out[k] = Number((out[k] / sum).toFixed(4))
  return out
}

export function buildSkillChecklist(job, userSkills = [], customTechDefs) {
  const jdTech = job.tech?.length ? job.tech : extractTech(`${job.title || ''} ${job.jdText || ''}`, customTechDefs)
  const ownSet = new Map()
  for (const s of userSkills) {
    const clean = String(s ?? '').trim()
    if (clean) ownSet.set(clean.toLowerCase(), clean)
  }

  // Also match custom skills (not in tech dictionary) directly against JD text.
  const jdHay = `${job.title || ''}\n${job.jdText || ''}`.toLowerCase()
  const rows = []
  const seen = new Set()
  for (const tech of jdTech) {
    const key = tech.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const ownHit = ownSet.has(key)
    rows.push({ name: tech, inJd: true, hasSkill: ownHit, state: ownHit ? 'hit' : 'missing' })
  }
  for (const [key, label] of ownSet) {
    if (seen.has(key)) continue
    const inJd = jdHay.includes(key)
    if (inJd) {
      seen.add(key)
      rows.push({ name: label, inJd: true, hasSkill: true, state: 'hit' })
    }
  }
  const jdRows = rows.filter(r => r.inJd)
  const hitCount = jdRows.filter(r => r.state === 'hit').length
  const rate = jdRows.length > 0 ? Math.round((hitCount / jdRows.length) * 100) : 70
  return { items: rows, jdSkillCount: jdRows.length, hitCount, rate }
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

export function computeRank(job, { userSkills = [], userSkillLevels = null, cityTable, weights = DEFAULT_RANK_WEIGHTS, customTechDefs, now = Date.now(), salaryBenchmarkWan = 40 } = {}) {
  const econ = cityEconomics(job, cityTable)
  const checklist = buildSkillChecklist(job, userSkills, customTechDefs)
  const skillMatch = userSkillLevels ? buildProficiencyMatch(job, userSkillLevels) : null
  const sem = typeof job.semanticScore === 'number' && job.semanticScore !== null ? job.semanticScore : null

  const skillRate = skillMatch && skillMatch.proficiencyRate !== null ? skillMatch.proficiencyRate : checklist.rate
  let techScore
  if (sem !== null) techScore = 0.35 * (job.score || 0) + 0.25 * skillRate + 0.4 * sem
  else techScore = 0.4 * (job.score || 0) + 0.6 * skillRate
  techScore = Math.round(clamp(techScore, 0, 100))

  const annualMidWan = econ.annualMinWan !== null && econ.annualMaxWan !== null
    ? (econ.annualMinWan + econ.annualMaxWan) / 2
    : null
  const salaryScore = annualMidWan !== null ? Math.round(clamp((annualMidWan / Math.max(10, salaryBenchmarkWan)) * 100, 0, 100)) : 40

  const cityScore = econ.cityScore

  const hc = job.hc
  const hcScore = hc === null || hc === undefined || Number.isNaN(Number(hc))
    ? 50
    : Number(hc) >= 50 ? 85 : Math.round(clamp(45 + Number(hc), 45, 85))

  let deadlineScore = 60
  let daysLeft = null
  if (job.deadline) {
    const d = new Date(`${job.deadline}T23:59:59`)
    if (!Number.isNaN(d.getTime())) {
      daysLeft = Math.ceil((d.getTime() - now) / 86400000)
      if (daysLeft < 0) deadlineScore = 0
      else if (daysLeft <= 14) deadlineScore = 95
      else if (daysLeft <= 30) deadlineScore = 85
      else if (daysLeft <= 90) deadlineScore = 72
    }
  }

  const w = normalizeWeights(weights)
  const overall = Math.round(w.tech * techScore + w.salary * salaryScore + w.city * cityScore + w.hc * hcScore + w.deadline * deadlineScore)
  return {
    overall,
    weights: w,
    breakdown: { tech: techScore, salary: salaryScore, city: cityScore, hc: hcScore, deadline: deadlineScore },
    itemMatchRate: checklist.rate,
    proficiencyRate: skillMatch ? skillMatch.proficiencyRate : null,
    semanticScore: sem,
    daysLeft,
  }
}

export function decorateJob(job, opts = {}) {
  return {
    ...job,
    economics: cityEconomics(job, opts.cityTable || []),
    checklist: buildSkillChecklist(job, opts.userSkills || [], opts.customTechDefs),
    skillMatch: opts.userSkillLevels ? buildProficiencyMatch(job, opts.userSkillLevels) : null,
    rank: computeRank(job, opts),
  }
}
