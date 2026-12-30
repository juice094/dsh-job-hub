// Skill proficiency extraction & graded matching: 精通(4) / 熟练(3,含掌握) / 熟悉(2) / 了解(1).
// Pure functions, offline deterministic; shared by ranking, panel matrix and unit tests.

export const LEVEL_LABEL = { 4: '精通', 3: '熟练', 2: '熟悉', 1: '了解', 0: '未标注' }

const QUALIFIER_RE = /精通|熟练掌握|熟练|掌握|熟悉|了解过|了解|接触过/g

function qualifierLevel(token) {
  if (token === '精通') return 4
  if (token === '熟练掌握' || token === '熟练' || token === '掌握') return 3
  if (token === '熟悉') return 2
  return 1 // 了解 / 了解过 / 接触过
}

// [canonicalName, regexFragment] ordered roughly by domain; overlapping spans keep longest match.
const CATALOG = [
  ['Docker Compose', 'Docker\\s*Compose'],
  ['MyBatis-Plus', 'MyBatis\\s*-?\\s*Plus'],
  ['Spring Boot', 'Spring\\s*Boot'],
  ['Spring Cloud', 'Spring\\s*Cloud'],
  ['Spring AI', 'Spring\\s*AI'],
  ['Spring MVC', 'Spring\\s*MVC'],
  ['Spring', 'Spring'],
  ['Node.js', 'Node\\.js|NodeJS'],
  ['TypeScript', 'TypeScript'],
  ['JavaScript', 'JavaScript'],
  ['Java', 'Java'],
  ['Python', 'Python'],
  ['C++', 'C\\+\\+'],
  ['Rust', 'Rust'],
  ['Golang', 'Golang|Go语言'],
  ['MySQL', 'MySQL'],
  ['PostgreSQL', 'PostgreSQL'],
  ['SQLite', 'SQLite'],
  ['Redis', 'Redis'],
  ['Kafka', 'Kafka'],
  ['RabbitMQ', 'RabbitMQ'],
  ['Elasticsearch', 'Elasticsearch'],
  ['MyBatis', 'MyBatis'],
  ['Docker', 'Docker'],
  ['Kubernetes', 'Kubernetes|K8s'],
  ['Linux', 'Linux'],
  ['Nginx', 'Nginx'],
  ['Git', 'Git'],
  ['Vue', 'Vue(?:\\s*3)?'],
  ['React', 'React'],
  ['Vite', 'Vite'],
  ['Express', 'Express(?:\\.js)?'],
  ['Flask', 'Flask'],
  ['FastAPI', 'FastAPI'],
  ['MCP', 'MCP'],
  ['Agent', 'Agent|智能体'],
  ['LLM', 'LLM|大模型'],
  ['RAG', 'RAG'],
  ['LangChain', 'LangChain'],
  ['LangGraph', 'LangGraph'],
  ['Ollama', 'Ollama'],
  ['Prompt工程', 'Prompt(?:\\s*Engineering)?|提示词'],
  ['Function Calling', 'Function\\s*Calling|Tool\\s*Calling|工具调用'],
  ['Cordis', 'Cordis'],
  ['Flowable', 'Flowable'],
  ['JUnit', 'JUnit(?:\\s*5)?'],
  ['JVM', 'JVM'],
  ['微服务', '微服务'],
  ['消息队列', '消息队列'],
  ['并发/多线程', '并发|多线程'],
]

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildMatcher(defs) {
  const compiled = defs.map(([name, frag]) => {
    const left = /^[A-Za-z0-9]/.test(frag) ? '(?<![A-Za-z0-9_])' : ''
    const right = /[A-Za-z0-9]$/.test(frag) ? '(?![A-Za-z0-9_])' : ''
    return { name, re: new RegExp(left + '(?:' + frag + ')' + right, 'gi') }
  })
  return (text) => {
    const s = String(text || '')
    const hits = []
    for (const { name, re } of compiled) {
      re.lastIndex = 0
      let m
      while ((m = re.exec(s)) !== null) {
        hits.push({ name, start: m.index, end: m.index + m[0].length })
        if (m[0].length === 0) re.lastIndex++
      }
    }
    // Keep longest span for overlapping matches (Spring Boot beats Spring; MyBatis-Plus beats MyBatis).
    hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)
    const chosen = []
    for (const h of hits) {
      if (!chosen.some(c => h.start < c.end && c.start < h.end)) chosen.push(h)
    }
    chosen.sort((a, b) => a.start - b.start)
    return chosen
  }
}

const baseMatch = buildMatcher(CATALOG)

function matcherWithExtra(extraNames = []) {
  const names = [...new Set(extraNames.map(x => String(x || '').trim()).filter(Boolean))]
  const extraDefs = names.filter(n => !CATALOG.some(([c]) => c.toLowerCase() === n.toLowerCase())).map(n => [n, escapeRe(n)])
  return extraDefs.length ? buildMatcher([...CATALOG, ...extraDefs]) : baseMatch
}

function resolveCanonical(name, allNames) {
  const clean = String(name || '').trim()
  const lower = clean.toLowerCase()
  return allNames.find(c => c.toLowerCase() === lower) || clean
}

function allCanonicalNames(extraNames = []) {
  return [...CATALOG.map(([c]) => c), ...extraNames.map(x => String(x || '').trim()).filter(Boolean)]
}

// Walk text lines/clauses with a running qualifier level within each line; returns per-canonical max/agg info.
function scanLevels(text, extraNames = []) {
  const matchSkills = matcherWithExtra(extraNames)
  const byCanon = new Map()
  const lines = String(text || '').split(/[\n；;。]+/)
  for (const line of lines) {
    if (!line.trim()) continue
    let curLevel = 0
    let curExplicit = false
    const clauses = line.split(/[，,]/)
    for (const clause of clauses) {
      const skills = matchSkills(clause)
      const quals = []
      QUALIFIER_RE.lastIndex = 0
      let qm
      while ((qm = QUALIFIER_RE.exec(clause)) !== null) {
        quals.push({ start: qm.index, level: qualifierLevel(qm[0]), isQual: true })
      }
      const events = [
        ...quals.map(q => ({ ...q, len: 0 })),
        ...skills.map(s => ({ start: s.start, canonical: s.name, isQual: false })),
      ].sort((a, b) => a.start - b.start || (a.isQual === b.isQual ? 0 : a.isQual ? -1 : 1))

      for (const ev of events) {
        if (ev.isQual) {
          curLevel = ev.level
          curExplicit = true
        } else {
          const lvl = curLevel || 2
          const prev = byCanon.get(ev.canonical)
          byCanon.set(ev.canonical, {
            level: prev ? Math.max(prev.level, lvl) : lvl,
            explicit: Boolean((prev && prev.explicit) || (curLevel > 0)),
            explicitCount: (prev ? prev.explicitCount : 0) + (curLevel > 0 ? 1 : 0),
            occurrences: (prev ? prev.occurrences : 0) + 1,
          })
        }
      }
    }
  }
  return byCanon
}

// Build candidate proficiency map from resume skillsDetail prose + flat skill list (fallback level 2).
export function buildCandidateLevelMap(skillsDetail = '', skills = [], extraKeywords = []) {
  const extraNames = [...(Array.isArray(skills) ? skills : []), ...(Array.isArray(extraKeywords) ? extraKeywords : [])]
  const scanned = scanLevels(skillsDetail || '', extraNames)
  const out = {}
  for (const [canon, v] of scanned) out[canon] = { level: v.level, label: LEVEL_LABEL[v.level], explicit: Boolean(v.explicitCount) }

  const known = new Set(Object.keys(out).map(k => k.toLowerCase()))
  const allNames = allCanonicalNames(extraNames)
  for (const raw of [...(Array.isArray(skills) ? skills : []), ...(Array.isArray(extraKeywords) ? extraKeywords : [])]) {
    const clean = String(raw || '').trim()
    if (!clean) continue
    const canon = resolveCanonical(clean, allNames)
    if (!known.has(canon.toLowerCase())) {
      out[canon] = { level: 2, label: LEVEL_LABEL[2], explicit: false }
      known.add(canon.toLowerCase())
    }
  }
  return out
}

// Extract JD required skill levels. Overlapping occurrences keep the highest required level (strictest clause).
export function extractJdRequirements(jdText, title = '', extraNames = []) {
  const byCanon = scanLevels(jdText || '', extraNames)
  const allNames = allCanonicalNames(extraNames)
  const titleSkills = new Set(matcherWithExtra(extraNames)(String(title || '')).map(s => s.name))
  const out = []
  for (const [canon, v] of byCanon) {
    out.push({
      name: resolveCanonical(canon, allNames),
      level: v.level,
      levelLabel: LEVEL_LABEL[v.level],
      explicit: Boolean(v.explicitCount),
      inTitle: titleSkills.has(canon),
    })
  }
  return out
}

// Graded proficiency match: hit (达标) / partial (差一档) / low (差两档及以上) / missing (未具备).
export function buildProficiencyMatch(job, candidateLevels = {}, extraNames = []) {
  const title = String(job?.title || '')
  let reqs = extractJdRequirements(job?.jdText || '', title, extraNames)
  if (!reqs.length && Array.isArray(job?.tech)) {
    reqs = job.tech.map(t => ({ name: String(t), level: 2, levelLabel: LEVEL_LABEL[2], explicit: false, inTitle: matcherWithExtra([t])(title).length > 0 }))
  }
  const candEntries = Object.entries(candidateLevels || {})
  const findCand = (name) => {
    const lower = String(name).toLowerCase()
    const hit = candEntries.find(([k]) => k.toLowerCase() === lower)
    return hit ? hit[1] : null
  }

  let wSum = 0
  let weighted = 0
  const counts = { hit: 0, partial: 0, low: 0, missing: 0 }
  const items = reqs.map(r => {
    const cand = findCand(r.name)
    const selfLevel = cand ? Number(cand.level) || 0 : 0
    const hasSkill = selfLevel > 0
    let state, ratio
    if (!hasSkill) { state = 'missing'; ratio = 0 }
    else if (selfLevel >= r.level) { state = 'hit'; ratio = 1 }
    else if (selfLevel === r.level - 1) { state = 'partial'; ratio = 0.6 }
    else { state = 'low'; ratio = 0.3 }
    counts[state] += 1
    const weight = r.level + (r.inTitle ? 2 : 0) // 精通/熟练权重大于了解；标题核心技能额外加权
    wSum += weight
    weighted += ratio * weight
    return {
      name: r.name,
      inJd: true,
      jdLevel: r.level,
      jdLevelLabel: r.levelLabel,
      jdExplicit: r.explicit,
      selfLevel,
      selfLevelLabel: selfLevel > 0 ? LEVEL_LABEL[selfLevel] : '未掌握',
      hasSkill,
      state,
      inTitle: r.inTitle,
    }
  })

  items.sort((a, b) => ((b.jdLevel + (b.inTitle ? 2 : 0)) - (a.jdLevel + (a.inTitle ? 2 : 0))) || a.name.localeCompare(b.name))
  return {
    items,
    proficiencyRate: wSum > 0 ? Math.round((weighted / wSum) * 100) : null,
    hitCount: counts.hit,
    partialCount: counts.partial,
    lowCount: counts.low,
    missingCount: counts.missing,
    jdSkillCount: items.length,
  }
}
