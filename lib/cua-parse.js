// Structure-adaptive parser for browser UIA accessibility trees (pure JS, zero Node imports).
// Works both inside node:test and inside cua_run_code via dynamic import.
// Three layers:
//   1. 'links'      : job-URL Hyperlink anchors + smallest reasonable ancestor container subtree
//   2. 'hierarchy'  : salary semantic anchors + UIA indent parent-child subtree clustering
//   3. 'separators' : chat/apply action button sequence splitting
// Field roles inside each card are classified by REGEX FEATURES (order-independent), never fixed indices.

export const JOB_URL_RE = /(job_detail\/|\/pc\/job\/|\/job\/\d+|jobdetail\/|\/intern\/\d+|\/position\/\d+|\/jobs\/\d+|\/jobinfo\/)/i
const ACTION_RE = /^(?:去聊聊|聊一聊|立即沟通|立即投递|投递|投递简历|申请职位|投简历|查看详情|收藏|已收藏|立即申请|Apply)$/i
const ACTIVITY_RE = /(处理简历|回复率高|喜欢聊天|刚刚活跃|在线|今日活跃|分钟前回复|今日回复|小时前在线|简历处理快|沟通达人)/i
const EXP_DEGREE_RE = /^(?:\d+\s*年(?:及以上|以内)?|\d+\s*-\s*\d+\s*年|应届(?:毕业生|生)?|在校生|经验不限|学历不限|无需经验|本科|硕士|博士|大专|中专|中技|高中|统招本科)$/i
const CITY_HINT_RE = /(北京|上海|天津|重庆|广州|深圳|杭州|南京|苏州|成都|武汉|西安|厦门|长沙|合肥|郑州|青岛|济南|宁波|佛山|东莞|大连|沈阳|无锡|福州|昆明|南昌|石家庄|太原|兰州|海口|贵阳|南宁|哈尔滨|长春|乌鲁木齐|呼和浩特|银川|西宁|拉萨|香港|台北|Remote|远程)/
const COMPANY_END_RE = /(?:有限责任公司|股份有限公司|集团有限公司|有限公司|集团|公司)$/u
const SALARY_RE = /(?:\d+(?:\.\d+)?\s*(?:千|万|[kK])?\s*[-–—~至]\s*\d+(?:\.\d+)?\s*(?:千|万|[kK])|\d+(?:\.\d+)?\s*(?:万\/年|[kK千]·?\d*薪?|\s*-\s*\d+\s*\/h|\s*\/hour))/i

function stripPua(text) {
  return String(text ?? '').replace(/[\uE000-\uF8FF\uFFFC]/g, '').replace(/\u00A0/g, ' ').trim()
}

export function isSalaryToken(token) {
  const t = stripPua(token)
  if (!t || t.length > 40 || /(年|岁)/.test(t.replace(/\/年|薪/g, ''))) return false
  return SALARY_RE.test(t)
}

function isCityToken(token) {
  const t = stripPua(token)
  // Real location labels like "上海", "上海·徐汇区", "北京-朝阳区" never contain whitespace or long title words.
  if (!t || t.length > 14 || /\s/.test(t) || /(招聘|职位|开发|工程|银行|面试|薪资|万|千)/.test(t)) return false
  return CITY_HINT_RE.test(t) || /^[一-龥]{2,4}[区县]$/.test(t)
}

function companyPart(token) {
  const t = stripPua(token)
  const first = t.split(/\s+/)[0] || ''
  if (COMPANY_END_RE.test(first)) return first.slice(0, 120)
  const m = t.match(/^(.+?(?:有限责任公司|股份有限公司|集团有限公司|有限公司))/u)
  return m ? m[1].slice(0, 120) : ''
}

// Parse UIA text lines into an indented node tree.
export function parseUiaNodes(treeText) {
  const lines = String(treeText ?? '').split('\n')
  const nodes = []
  const stack = []
  for (const raw of lines) {
    const m = raw.match(/^(\s*)-\s+\[([^\]]+)\]\s+(\S+)(.*)$/)
    if (!m) continue
    const indent = m[1].length
    const rest = m[4]
    const labelMatch = rest.match(/"([^"]+)"/)
    const valMatch = rest.match(/\s=\s"([^"]+)"/)
    const label = stripPua(labelMatch ? labelMatch[1] : '')
    const value = stripPua(valMatch ? valMatch[1] : '')
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    const node = {
      id: m[2], role: m[3], label, value, indent,
      parent: stack.length ? stack[stack.length - 1] : null,
      children: [], textTokens: [],
    }
    if (stack.length) stack[stack.length - 1].children.push(node)
    nodes.push(node)
    stack.push(node)
  }
  // Precompute text tokens per node bottom-up (Text/Hyperlink/Button labels + Hyperlink URLs separately)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    const own = (n.role === 'Text' || n.role === 'Hyperlink' || n.role === 'Button') && n.label && n.label.length < 300 ? [n.label] : []
    n.textTokens = own.concat(...n.children.map(c => c.textTokens))
  }
  return nodes
}

export function classifyCardTokens(rawTokens, { platform = '51job', url = '' } = {}) {
  // Clean tokens: remove action words, merge non-empty
  const tokens = rawTokens.map(stripPua).filter(s => s && !ACTION_RE.test(s))
  if (tokens.length < 2) return null

  const salary = tokens.find(t => isSalaryToken(t)) || ''
  const companyToken = tokens.find(t => !!companyPart(t)) || ''
  const company = companyPart(companyToken)
  const salIdxForCity = tokens.indexOf(salary)
  const city = tokens.find((t, i) => i >= salIdxForCity && isCityToken(t) && (!companyToken || !t.includes(company.slice(0, 4))))
    || tokens.find(t => isCityToken(t) && (!companyToken || !t.includes(company.slice(0, 4))))
    || ''

  // Title = first token that is NOT salary/city/company/exp-degree/activity/pure benefit tag before company
  const compIdx = companyToken ? tokens.indexOf(companyToken) : tokens.length
  const windowTokens = tokens.slice(0, Math.max(1, compIdx))
  const title = windowTokens.find(t =>
    t !== salary && t !== city && !EXP_DEGREE_RE.test(t) && !ACTIVITY_RE.test(t) &&
    t.length >= 2 && t.length <= 60 && !/^(?:五险一金|双休|交通补贴|餐饮补贴|节日福利)$/.test(t),
  ) || windowTokens.find(t => t.length >= 2 && !isSalaryToken(t)) || ''

  if (!title || !salary) return null
  const skip = new Set([title, salary, city].filter(Boolean))
  const tags = []
  for (const t of tokens) {
    if (skip.has(t) || t === companyToken) continue
    if (ACTIVITY_RE.test(t) || EXP_DEGREE_RE.test(t) && tags.length < 2) {
      if (tags.length < 8 && t.length < 16) tags.push(t) // keep exp/degree as useful meta tags too
      continue
    }
    if (t.length <= 20 && tags.length < 12) tags.push(t)
  }
  const uniqTags = [...new Set(tags)].filter(t => t !== salary && t !== title).slice(0, 12)
  const jdText = tokens.join(' · ').slice(0, 6000)
  return { title: title.slice(0, 200), company, city, salary: salary.slice(0, 60), tags: uniqTags, jdText, url, platform }
}

function pickStrategyLinks(nodes, opts) {
  const linkNodes = nodes.filter(n => n.role === 'Hyperlink' && JOB_URL_RE.test(n.value) && n.value.startsWith('http'))
  if (!linkNodes.length) return null
  const usedIds = new Set()
  const jobs = []
  const strategies = new Set()

  for (const ln of linkNodes) {
    if ([...usedIds].some(id => containerHas(ln, id))) continue
    // Find smallest ancestor whose subtree has 3..70 tokens and (has salary or >= 4 tokens)
    let container = ln.parent
    let hops = 0
    while (container && hops < 8) {
      const cnt = container.textTokens.length
      const hasSal = container.textTokens.some(t => isSalaryToken(t))
      if (cnt >= 3 && cnt <= 70 && (hasSal || cnt >= 6)) break
      container = container.parent
      hops += 1
    }
    if (!container || usedIds.has(container.id)) continue
    const job = classifyCardTokens(container.textTokens, { ...opts, url: ln.value })
    if (job) {
      jobs.push(job)
      markSubtree(container, usedIds)
      strategies.add('links')
    }
  }
  return jobs.length ? jobs : null
}

function containerHas(node, containerId) {
  let p = node.parent
  while (p) { if (p.id === containerId) return true; p = p.parent }
  return false
}

function markSubtree(container, set) {
  set.add(container.id)
  for (const c of container.children) markSubtree(c, set)
}

function pickStrategyHierarchy(nodes, opts) {
  const salNodes = nodes.filter(n => (n.role === 'Text' || n.role === 'Hyperlink' || n.role === 'Button') && isSalaryToken(n.label))
  if (salNodes.length < 2) return null
  const chosen = []
  const usedContainers = new Set()
  const salCount = (tokens) => tokens.filter(t => isSalaryToken(t)).length

  for (const sn of salNodes) {
    let already = false
    for (const id of usedContainers) { let p = sn; while (p) { if (p.id === id) { already = true; break } p = p.parent } if (already) break }
    if (already) continue

    let container = sn.parent
    let hops = 0
    while (container && hops < 8) {
      const tokens = container.textTokens
      const nonSalCount = tokens.filter(t => !isSalaryToken(t) && !ACTIVITY_RE.test(t) && t.length >= 2).length
      if (tokens.length > 55 || salCount(tokens) > 1) { container = null; break }
      if (nonSalCount >= 2 && tokens.length >= 3) break
      container = container.parent
      hops += 1
    }
    if (!container || usedContainers.has(container.id)) continue
    const job = classifyCardTokens(container.textTokens, opts)
    if (job) { jobsPushSafe(chosen, job); markSubtree(container, usedContainers) }
  }
  return chosen.length ? chosen : null
}

function jobsPushSafe(list, item) {
  if (!list.some(x => `${x.company}|${x.title}|${x.city}` === `${item.company}|${item.title}|${item.city}`)) list.push(item)
}

function pickStrategySeparators(treeText, opts) {
  const raw = String(treeText ?? '')
  const docIdx = raw.indexOf('automationId="RootWebArea"')
  const lines = (docIdx >= 0 ? raw.slice(docIdx) : raw).split('\n')
  const tokens = []
  for (const line of lines) {
    const m = line.match(/\] (?:Text|Hyperlink|Button) (?:[^"]* )?"([^"]+)"/)
    if (m) tokens.push(stripPua(m[1]))
  }
  // Slice between filter bar and footer
  const endIdx = tokens.findIndex((s, i) => i > 20 && s === '热门城市')
  const body = tokens.slice(0, endIdx > 0 ? endIdx : tokens.length)
  const SEP = new Set(['去聊聊', '聊一聊', '立即沟通'])
  const groups = []
  let cur = []
  for (const s of body) {
    if (SEP.has(s)) { if (cur.length) groups.push(cur); cur = [] }
    else if (!ACTION_RE.test(s)) cur.push(s)
  }
  const jobs = []
  for (const g of groups) {
    const job = classifyCardTokens(g, opts)
    if (job) jobsPushSafe(jobs, job)
  }
  return jobs.length ? jobs : null
}

export function parseJobsAdaptive(treeText, options = {}) {
  const opts = { platform: options.platform || '51job', ...options }
  let strategy = 'none'
  let jobs = null

  const nodes = parseUiaNodes(treeText)
  jobs = pickStrategyLinks(nodes, opts)
  if (jobs && jobs.length) strategy = 'links'

  if (!jobs || jobs.length < 2) {
    const h = pickStrategyHierarchy(nodes, opts)
    if (h && h.length >= 2 && h.length > (jobs ? jobs.length : 0)) { jobs = h; strategy = 'hierarchy' }
  }
  if (!jobs || jobs.length < 2) {
    const s = pickStrategySeparators(treeText, opts)
    if (s && s.length > (jobs ? jobs.length : 0)) { jobs = s; strategy = 'separators' }
  }
  const rawList = jobs || []
  const list = rawList.slice(0, options.maxCards || 30)
  return { jobs: list, strategy, count: list.length, duplicatesDropped: 0, nodeCount: nodes.length }
}

// Backward-compatible helpers kept for callers/tests
export function parseJobsFromStrings(strings, { platform = '51job' } = {}) {
  // Convert bare string list into synthetic UIA lines for separator/role classifier reuse
  const lines = strings.map((s, i) => `${' '.repeat(2 + i * 0)}- [s${i}] Text "${s}"`)
  return parseJobsAdaptive(lines.join('\n'), { platform }).jobs
}

export function extractJobsFromUiaTree(treeText, opts = {}) {
  return parseJobsAdaptive(treeText, opts).jobs
}

// Canonical per-card signature matching store fallback key fields (platform|company|title|city).
export function jobSignature(job, platform = '51job') {
  const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase()
  return `${norm(job.platform || platform)}|${norm(job.company)}|${norm(job.title)}|${norm(job.city)}`
}

export function filterSignatures(jobs, skipSignatures = [], platform = '51job') {
  const skip = new Set((Array.isArray(skipSignatures) ? skipSignatures : []).map(String))
  const kept = []
  const outSigs = []
  let skippedSeen = 0
  for (const j of jobs) {
    const sig = jobSignature(j, platform)
    if (skip.has(sig)) { skippedSeen += 1; continue }
    skip.add(sig)
    kept.push(j)
    outSigs.push(sig)
  }
  return { jobs: kept, signatures: outSigs, skippedSeen }
}
