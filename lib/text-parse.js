// Recruitment raw-text block parser and salary/tech helpers.
// Adapted for dsh-job-hub from the user's own 招聘信息对比器.html format (## title blocks).

// Parse 51job-style publish time string ('YYYY-MM-DD HH:mm:ss', China UTC+8) to epoch ms deterministically.
export function parsePublishTs(value) {
  const s = String(value ?? '').trim()
  if (!s) return 0
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
    const hh = Number(m[4] || 0), mm = Number(m[5] || 0), ss = Number(m[6] || 0)
    return Date.UTC(y, mo - 1, d, hh - 8, mm, ss)
  }
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : 0
}

export const DEFAULT_TECH_DEFS = [
  ['Java', 'java(?!script)'],
  ['Spring Boot', 'spring\\s*boot'],
  ['Spring Cloud', 'spring\\s*cloud'],
  ['MyBatis', 'mybatis'],
  ['MySQL', 'mysql'],
  ['Oracle', 'oracle'],
  ['Redis', 'redis'],
  ['Linux', 'linux'],
  ['Nginx', 'nginx'],
  ['Docker', 'docker'],
  ['Kubernetes', 'kubernetes|k8s'],
  ['微服务', '微服务'],
  ['分布式', '分布式'],
  ['消息队列', '消息队列|kafka|rabbitmq|rocketmq'],
  ['并发/多线程', '多线程|并发'],
  ['数据结构/算法', '数据结构|算法'],
  ['网络协议', 'tcp\\/?ip'],
  ['Go', 'golang|\\bgo\\b'],
  ['C++', 'c\\+\\+'],
  ['Python', 'python'],
  ['React', '\\breact\\b'],
  ['Vue', '\\bvue\\b'],
  ['TypeScript', 'typescript'],
  ['Node.js', 'node\\.?js'],
  ['CI/CD', 'ci\\/cd'],
  ['JVM', '\\bjvm\\b'],
  ['Dubbo', 'dubbo'],
  ['Elasticsearch', 'elasticsearch'],
  ['MongoDB', 'mongodb'],
  ['LLM/大模型', '大模型|\\bllm\\b|transformer|gpt|langchain'],
  ['RAG', '\\brag\\b|检索增强'],
]

function p2(n) {
  return String(n).padStart(2, '0')
}

export function compileTechDefs(customDefs) {
  const list = Array.isArray(customDefs) && customDefs.length ? customDefs : DEFAULT_TECH_DEFS
  const out = []
  for (const item of list.slice(0, 100)) {
    if (!Array.isArray(item) || item.length < 2) continue
    const name = String(item[0]).trim().slice(0, 40)
    if (!name) continue
    try {
      const re = item[1] instanceof RegExp ? item[1] : new RegExp(String(item[1]), 'i')
      out.push([name, re])
    } catch { /* skip invalid custom regex */ }
  }
  return out
}

export function extractTech(text, customDefs) {
  const defs = compileTechDefs(customDefs)
  const hay = String(text ?? '')
  return defs.filter(([, re]) => { re.lastIndex = 0; return re.test(hay) }).map(([n]) => n)
}

export function parseSalaryDetail(salary = '', text = '') {
  const combined = `${salary}\n${text}`.slice(0, 2000)
  let payMin = null
  let payMax = null
  // Annual salary MUST be checked before monthly: "20-40万/年" or "年薪20-40万" -> convert annual wan to monthly K using months.
  const mm = combined.match(/[·•・]\s*(\d{1,2})\s*薪/) || combined.match(/(\d{1,2})\s*薪/)
  const months = mm ? Math.min(24, Math.max(1, Number(mm[1]))) : 12
  const annualRange = combined.match(/(?:年薪\s*[:：]?\s*)?(\d+(?:\.\d+)?)\s*万?\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*万(?:元)?\s*(?:\/|每|一)\s*年/)
    || combined.match(/年薪\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*万/)
  if (annualRange) {
    payMin = Math.round((Number(annualRange[1]) * 10 / months) * 100) / 100
    payMax = Math.round((Number(annualRange[2]) * 10 / months) * 100) / 100
    return { payMin, payMax, months }
  }
  const m = combined.match(/(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*[kK千]/) ||
    combined.match(/(\d+(?:\.\d+)?)\s*[kK]\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*[kK]/) ||
    combined.match(/(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*万(?!元?\s*(?:\/|每)\s*年)/)
  if (m) {
    const scale = /万/.test(m[0]) ? 10 : 1
    payMin = Number(m[1]) * scale
    payMax = Number(m[2]) * scale
  } else {
    const qm = combined.match(/(\d+(?:\.\d+)?)\s*千\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*(?:千|万|[kK])?/)
    if (qm) {
      const multEnd = /万/.test(combined.slice(qm.index, qm.index + qm[0].length)) ? 10 : 1
      payMin = Number(qm[1]); payMax = Number(qm[2]) * multEnd
    } else {
      const sm = combined.match(/(\d+(?:\.\d+)?)\s*[kK千]/)
      if (sm) payMin = payMax = Number(sm[1])
      else {
        const ym = combined.match(/(\d{4,6})\s*[-–]\s*(\d{4,6})/)
        if (ym) { payMin = Number(ym[1]) / 1000; payMax = Number(ym[2]) / 1000 }
      }
    }
  }
  return { payMin, payMax, months }
}

export function splitBlocks(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n')
  const marks = []
  lines.forEach((l, i) => { if (/^#{1,2}\s+\S/.test(l)) marks.push(i) })
  if (!marks.length) {
    const w = String(text ?? '').trim()
    return w ? [w] : []
  }
  const blocks = []
  for (let i = 0; i < marks.length; i++) {
    const s = marks[i]
    const e = i + 1 < marks.length ? marks[i + 1] : lines.length
    blocks.push(lines.slice(s, e).join('\n'))
  }
  return blocks
}

export function parseBlock(raw, customDefs) {
  const source = String(raw ?? '').replace(/\r/g, '').trim()
  const lines = source.split('\n')
  const rec = {
    title: '', company: '', city: '', district: '',
    payMin: null, payMax: null, months: 12,
    hc: null, deadline: '', updated: '',
    tech: [], url: '', raw: source,
  }
  const tm = source.match(/^#{1,3}\s*(.+)$/m)
  rec.title = (tm ? tm[1] : (lines.find(l => l.trim()) || '')).trim()

  const sd = parseSalaryDetail('', source)
  rec.payMin = sd.payMin
  rec.payMax = sd.payMax
  rec.months = sd.months

  const cm = source.match(/([\u4e00-\u9fa5]{2,10})\s*[-–—]\s*([\u4e00-\u9fa5]{2,10}?(?:新区|区|县|市|镇))/)
  if (cm) { rec.city = cm[1]; rec.district = cm[2] }

  const hm = source.match(/招聘人数[:：]\s*(\d+)/) || source.match(/招\s*(\d+)\s*人/)
  if (hm) rec.hc = Math.max(0, Number(hm[1]))

  const dm = source.match(/截止日期[:：]\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/) ||
    source.match(/截止日期[:：]\s*(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (dm) rec.deadline = `${dm[1]}-${p2(dm[2])}-${p2(dm[3])}`

  const um = source.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日更新/)
  if (um) rec.updated = `${Number(um[1])}月${Number(um[2])}日`
  else if (/今日更新/.test(source)) rec.updated = '今日'

  const roleRe = /(HRBP|HR|招聘|人事|经理|总监|专员|主管|CTO|CEO|架构师|工程师|合伙人|创始人|负责人)/
  for (const l of lines) {
    const s = l.trim()
    const c2 = s.match(/^([^·•・\s]{1,16})[·•・]\s*(.{2,})$/u)
    if (c2 && roleRe.test(c2[1])) { rec.company = c2[2].trim(); break }
  }

  const um2 = source.match(/https?:\/\/[^\s"'<>）)]+/i)
  if (um2) rec.url = um2[0]
  rec.tech = extractTech(source, customDefs)
  return rec
}

export function parsePasteText(text, { platform = 'paste', customDefs, profile = {} } = {}) {
  const blocks = splitBlocks(text)
  const out = []
  for (const block of blocks) {
    const b = parseBlock(block, customDefs)
    if (!b.title || b.title.length > 120) continue
    out.push({
      platform,
      externalId: '',
      title: b.title,
      company: b.company,
      city: b.district ? `${b.city}·${b.district}` : b.city,
      salary: b.payMin != null ? `${b.payMin}-${b.payMax}K·${b.months}薪` : '',
      url: b.url,
      jdText: b.raw,
      tags: b.tech,
      tech: b.tech,
      payMin: b.payMin,
      payMax: b.payMax,
      months: b.months,
      hc: b.hc,
      deadline: b.deadline,
      district: b.district,
    })
  }
  void profile
  return out
}
