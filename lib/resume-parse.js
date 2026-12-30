// Pure Markdown resume parser for linking dsh-job-hub with juice094/resume handwritten truth source.
// Zero Node imports so it stays deterministic and trivially unit-testable.

export const RESUME_SKILL_LEXICON = [
  { name: 'Java', re: /(?<![A-Za-z0-9])Java(?![A-Za-z0-9])/i },
  { name: 'Spring Boot', re: /Spring\s*Boot/i },
  { name: 'Spring AI', re: /Spring\s*AI/i },
  { name: 'Spring Cloud', re: /Spring\s*Cloud/i },
  { name: 'Spring MVC', re: /Spring\s*MVC/i },
  { name: 'MyBatis-Plus', re: /MyBatis-Plus/i },
  { name: 'MyBatis', re: /(?<![A-Za-z-])MyBatis(?![-A-Za-z])/i },
  { name: 'MySQL', re: /MySQL/i },
  { name: 'Redis', re: /Redis/i },
  { name: 'Kafka', re: /Kafka/i },
  { name: 'Flowable', re: /Flowable/i },
  { name: 'JeecgBoot', re: /JeecgBoot/i },
  { name: 'Shiro', re: /Shiro/i },
  { name: 'JWT', re: /\bJWT\b/i },
  { name: 'Flyway', re: /Flyway/i },
  { name: 'Docker', re: /Docker(?!\s+Compose)/i },
  { name: 'Docker Compose', re: /Docker\s+Compose/i },
  { name: 'Linux', re: /\bLinux\b/i },
  { name: 'Nginx', re: /\bNginx\b/i },
  { name: 'Maven', re: /\bMaven\b/i },
  { name: 'JUnit 5', re: /JUnit\s*5/i },
  { name: 'Node.js', re: /Node\.js|NodeJS/i },
  { name: 'TypeScript', re: /TypeScript/i },
  { name: 'JavaScript', re: /JavaScript/i },
  { name: 'Vue 3', re: /Vue\s*3/i },
  { name: 'React', re: /(?<![A-Za-z])React(?![A-Za-z])/i },
  { name: 'Vite', re: /\bVite\b/i },
  { name: 'Python', re: /Python/i },
  { name: 'Rust', re: /(?<![A-Za-z])Rust(?![A-Za-z])/i },
  { name: 'Tokio', re: /\bTokio\b/i },
  { name: 'MCP', re: /\bMCP\b/i },
  { name: 'RAG', re: /\bRAG\b/i },
  { name: 'BM25', re: /BM25/i },
  { name: 'Ollama', re: /Ollama/i },
  { name: 'Agent', re: /\bAgent\b/i },
  { name: 'Function Calling', re: /Function\s*Calling|Tool\s*Calling/i },
  { name: 'LangChain', re: /LangChain/i },
  { name: 'Cordis', re: /\bCordis\b/i },
  { name: 'SQLite', re: /SQLite/i },
  { name: 'Tauri', re: /\bTauri\b/i },
  { name: 'Playwright', re: /Playwright/i },
]

export function cleanInline(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function parseFrontmatter(markdown) {
  const text = String(markdown ?? '').replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) return { body: text, frontmatter: {} }
  const end = text.indexOf('\n---', 4)
  if (end < 0) return { body: text, frontmatter: {} }
  const block = text.slice(4, end)
  const frontmatter = {}
  for (const line of block.split('\n')) {
    const m = line.match(/^([\w-]+)\s*:\s*(.*)$/)
    if (!m) continue
    frontmatter[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return { body: text.slice(end + 4).trimStart(), frontmatter }
}

export function extractSkills(text, max = 40) {
  const s = String(text ?? '')
  const out = []
  for (const item of RESUME_SKILL_LEXICON) {
    if (item.re.test(s) && !out.includes(item.name)) out.push(item.name)
    if (out.length >= max) break
  }
  return out
}

function extractSections(body) {
  const lines = body.split('\n')
  const sections = {}
  let current = '__intro__'
  sections[current] = []
  for (const line of lines) {
    const m = line.match(/^##\s+(.+?)\s*$/)
    if (m) {
      current = m[1]
      if (!sections[current]) sections[current] = []
      continue
    }
    if (line.startsWith('### ') && current === '__intro__') continue
    sections[current].push(line)
  }
  const result = {}
  for (const [k, arr] of Object.entries(sections)) result[k] = arr.join('\n').trim()
  return result
}

function findSection(sections, prefixes) {
  for (const key of Object.keys(sections)) {
    if (prefixes.some(p => key === p || key.startsWith(p))) return sections[key]
  }
  return ''
}

export function parseProjectBlock(heading, chunk) {
  const parts = String(heading || '').split(/｜|\|/).map(p => p.trim()).filter(Boolean)
  const name = (parts[0] || cleanInline(heading, 60)).slice(0, 80)
  const period = (parts.find(p => /\d{4}\s*[./-]\s*\d{1,2}/.test(p)) || '').slice(0, 40)
  const linkRaw = parts.find(p => /https?:\/\//.test(p)) || ''
  const linkMatch = linkRaw.match(/https?:\/\/[^\s)]+/)
  const link = linkMatch ? linkMatch[0] : ''
  const role = parts.slice(1).filter(p => p !== period && !p.includes('http') && p !== link).join(' · ').slice(0, 80)
  const lines = chunk.split('\n').map(l => l.trim()).filter(Boolean)
  const techLineObj = lines.find(l => l.startsWith('`') && l.endsWith('`') && l.length > 2)
  const techRaw = techLineObj ? techLineObj.slice(1, -1).trim() : ''
  const tech = techRaw ? techRaw.split('·').map(t => t.trim()).filter(Boolean) : extractSkills(chunk, 15)
  const bullets = lines
    .filter(l => l.startsWith('- ') || /^\d+\.\s+/.test(l))
    .map(l => l.replace(/^-\s+/, '').replace(/^\d+\.\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 12)
  const description = [techRaw ? `技术栈：${techRaw}` : '', ...bullets].filter(Boolean).join('\n').slice(0, 8000)
  return {
    name,
    role,
    period,
    link,
    tech,
    bullets,
    description,
    achievements: bullets.filter(b => /\d+/.test(b) && /(测试|通过|验证|减少|无重复|压缩|覆盖)/.test(b)).slice(0, 2),
  }
}

export function parseResumeDocument(markdown, { variant = 'agent' } = {}) {
  const { body, frontmatter } = parseFrontmatter(markdown)
  const lines = body.split('\n')
  const sections = extractSections(body)
  const h1 = lines.find(l => l.startsWith('# '))
  const facts = {}
  for (const line of lines) {
    if (line.startsWith('## ')) break
    const m = line.match(/^-\s*\*\*([^*]+)\*\*\s*[：:]\s*(.+?)\s*$/)
    if (m) facts[m[1].trim()] = cleanInline(m[2], 300)
  }
  const expectRoleFull = facts['求职意向'] || ''
  const expectRole = expectRoleFull.replace(/[（(]\s*\d{4}\s*届[^)）]*[)）]/g, '').trim() || expectRoleFull
  const availability = facts['求职状态'] || ''
  const summary = facts['一句话定位'] || ''
  const advantages = findSection(sections, ['个人优势', '自我评价'])
    .split(/\n\s*\n/).map(s => s.replace(/^[-*]\s+/gm, '').trim()).filter(s => s && !s.startsWith('<!--')).join('\n\n')
  const skillsSection = findSection(sections, ['专业技能', '技能', '技术能力'])
  const skillsDetail = skillsSection.split('\n').map(l => l.trim()).filter(l => /^\d+\.\s+/.test(l)).join('\n')
  const skills = extractSkills(`${skillsSection}\n${advantages}\n${summary}`, 40)
  const projSection = findSection(sections, ['项目经历'])
  const projLines = projSection.split('\n')
  const projects = []
  let cur = null
  for (const line of projLines) {
    const m = line.match(/^###\s+(.+?)\s*$/)
    if (m) {
      if (cur) projects.push(parseProjectBlock(cur.heading, cur.lines.join('\n')))
      cur = { heading: m[1], lines: [] }
    } else if (cur) {
      cur.lines.push(line)
    }
  }
  if (cur) projects.push(parseProjectBlock(cur.heading, cur.lines.join('\n')))

  return {
    variant,
    variantLabel: variant === 'java' ? 'Java 保底版' : 'Agent 主投版',
    title: cleanInline(frontmatter.title || (h1 ? h1.slice(2) : ''), 120),
    source: cleanInline(frontmatter.source, 120),
    updated: cleanInline(frontmatter.updated, 30),
    expectRole,
    expectRoleFull,
    availability,
    summary: cleanInline(summary, 500),
    education: facts['教育背景'] || '',
    certificates: facts['证书荣誉'] || '',
    advantages: advantages.slice(0, 3000),
    skills,
    skillsDetail: skillsDetail.slice(0, 5000),
    projects,
  }
}

export function parseProfileFacts(markdown) {
  const { body } = parseFrontmatter(markdown)
  const facts = {}
  for (const line of body.split('\n')) {
    const m = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/)
    if (!m || m[1] === '事实' || /^-+$/.test(m[1])) continue
    facts[m[1].trim()] = m[2].trim()
  }
  return facts
}

export function experiencesTextFromProjects(projects = []) {
  return projects.map(p => `${p.name}${p.role ? `（${p.role}）` : ''}${p.period ? ` · ${p.period}` : ''}\n${(p.bullets || []).map(b => `- ${b}`).join('\n')}`).join('\n\n').slice(0, 6000)
}

export function buildResumeProfileFromParsed(doc, { existing = {}, profile = {}, pdfPath = '' } = {}) {
  const skills = Array.isArray(doc?.skills) && doc.skills.length ? doc.skills : (existing.skills || [])
  const expBase = experiencesTextFromProjects(doc?.projects || [])
  const expExtra = doc?.skillsDetail ? `\n\n专业技能明细：\n${doc.skillsDetail}` : ''
  return {
    skills,
    advantages: doc?.advantages || existing.advantages || '',
    summary: doc?.summary || existing.summary || '',
    expectRole: doc?.expectRole || existing.expectRole || '',
    expectCities: existing.expectCities || (profile.cities || []).join(', ') || '',
    experiencesText: `${expBase}${expExtra}`.slice(0, 6000) || existing.experiencesText || '',
    attachmentPath: pdfPath || existing.attachmentPath || '',
    skillsDetail: doc?.skillsDetail || existing.skillsDetail || '',
    variant: doc?.variant || 'agent',
    sourceTitle: doc?.title || '',
    sourceUpdated: doc?.updated || '',
  }
}
