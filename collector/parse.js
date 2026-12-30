// Pure parsers for RSS/Atom and HTML (JobPosting JSON-LD + optional link-pattern fallback).

export function decodeEntities(text) {
  return String(text ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function stripHtml(html, maxChars = 8000) {
  const text = decodeEntities(
    String(html ?? '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
  return text.replace(/\s+/g, ' ').trim().slice(0, maxChars)
}

// Optional source-level title whitelist regex (drops off-topic feed noise before upsert/scoring).
export function filterByTitleInclude(items, source = {}) {
  const pat = String(source?.titleInclude ?? '').trim()
  if (!pat) return items
  let re
  try { re = new RegExp(pat, 'i') } catch { return items }
  return items.filter(it => re.test(String(it?.title ?? '')))
}

function tagBlock(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = block.match(re)
  return m ? decodeEntities(m[1]).trim() : ''
}

function rssLink(block) {
  const href = block.match(/<link\b[^>]*href=["']([^"']+)["']/i)
  if (href) return decodeEntities(href[1]).trim()
  return tagBlock(block, 'link')
}

export function parseRss(xml, source = {}) {
  const text = String(xml ?? '')
  const blocks = [
    ...(text.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) ?? []),
    ...(text.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi) ?? []),
  ]
  const out = []
  for (const block of blocks.slice(0, 300)) {
    const title = stripHtml(tagBlock(block, 'title'), 200)
    if (!title) continue
    const url = rssLink(block)
    const guid = tagBlock(block, 'guid') || tagBlock(block, 'id')
    const desc = tagBlock(block, 'description') || tagBlock(block, 'summary') || tagBlock(block, 'content:encoded') || tagBlock(block, 'content')
    out.push({
      platform: source.platform || 'rss',
      // guid is used as externalId only when no URL exists; otherwise URL hash is the stable key
      url,
      title,
      company: '',
      city: '',
      salary: '',
      jdText: stripHtml(desc),
      tags: Array.isArray(source.tags) ? source.tags : [],
      ...(guid && !url ? { externalId: guid.slice(0, 160) } : {}),
    })
  }
  return filterByTitleInclude(out, source)
}

function locationCity(jobLocation) {
  const list = Array.isArray(jobLocation) ? jobLocation : jobLocation ? [jobLocation] : []
  for (const loc of list) {
    const addr = typeof loc === 'string' ? loc : loc?.address
    if (typeof addr === 'string' && addr) return addr.slice(0, 60)
    const locality = addr?.addressLocality
    if (Array.isArray(locality) && locality.length) return String(locality[0]).slice(0, 60)
    if (locality) return String(locality).slice(0, 60)
  }
  return ''
}

function salaryText(baseSalary) {
  if (!baseSalary) return ''
  if (typeof baseSalary === 'string' || typeof baseSalary === 'number') return String(baseSalary)
  const v = baseSalary.value
  if (typeof v === 'string' || typeof v === 'number') return `${v} ${baseSalary.currency ?? ''}`.trim()
  if (v && typeof v === 'object') {
    if (v.minValue !== undefined && v.maxValue !== undefined) return `${v.minValue}-${v.maxValue}`
    if (v.value !== undefined) return String(v.value)
  }
  return ''
}

function collectJsonLdNodes(node, out) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) { for (const item of node) collectJsonLdNodes(item, out); return }
  const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']]
  if (types.some(t => typeof t === 'string' && t.toLowerCase() === 'jobposting')) out.push(node)
  if (Array.isArray(node['@graph'])) collectJsonLdNodes(node['@graph'], out)
}

export function extractLinkItems(html, pageUrl, linkPattern, source = {}) {
  let re
  try { re = new RegExp(linkPattern, 'i') } catch { return [] }
  const out = []
  const seen = new Set()
  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = anchorRe.exec(String(html ?? ''))) !== null && out.length < 100) {
    const title = stripHtml(m[2], 200)
    if (title.length < 2) continue
    let url
    try { url = new URL(decodeEntities(m[1]), pageUrl).toString() } catch { continue }
    if (!re.test(url) || seen.has(url)) continue
    seen.add(url)
    out.push({ platform: source.platform || 'web', title, url, company: '', city: '', salary: '', jdText: title, tags: source.tags || [] })
  }
  return out
}

export function parseHtmlJobs(html, pageUrl, source = {}) {
  const scripts = [...String(html ?? '').matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
  const nodes = []
  for (const s of scripts) {
    const raw = s[1].replace(/<!--|-->/g, '').trim()
    try { collectJsonLdNodes(JSON.parse(raw), nodes) } catch { /* skip malformed block */ }
  }
  const jobs = []
  for (const n of nodes.slice(0, 100)) {
    const title = stripHtml(String(n.title ?? ''), 200)
    if (!title) continue
    let url = pageUrl
    if (n.url) { try { url = new URL(String(n.url), pageUrl).toString() } catch { /* keep pageUrl */ } }
    const org = n.hiringOrganization
    const ident = n.identifier
    jobs.push({
      platform: source.platform || 'official',
      externalId: ident && typeof ident === 'object' ? String(ident.value ?? '') : ident ? String(ident) : '',
      title,
      company: typeof org === 'string' ? org.slice(0, 120) : String(org?.name ?? '').slice(0, 120),
      city: locationCity(n.jobLocation),
      salary: salaryText(n.baseSalary),
      url,
      jdText: stripHtml(n.description),
      tags: Array.isArray(source.tags) ? source.tags : [],
    })
  }
  if (jobs.length === 0 && source.linkPattern) {
    return { jobs: extractLinkItems(html, pageUrl, source.linkPattern, source), format: 'links' }
  }
  return { jobs, format: 'json-ld' }
}

export function parseJsonJobs(text, source = {}) {
  let data
  try { data = JSON.parse(String(text ?? '')) } catch { throw new Error('JSON 源返回非合法 JSON') }
  const key = source.itemsKey || 'jobs'
  const list = Array.isArray(data) ? data : (Array.isArray(data?.[key]) ? data[key] : [])
  const fm = source.fieldMap && typeof source.fieldMap === 'object' ? source.fieldMap : {}
  const pick = (item, field, fallbacks) => {
    const keys = fm[field] ? [fm[field]] : fallbacks
    for (const k of keys) {
      const v = item?.[k]
      if (v !== undefined && v !== null && v !== '') return v
    }
    return ''
  }
  const out = []
  for (const it of list.slice(0, 300)) {
    if (!it || typeof it !== 'object') continue
    const title = String(pick(it, 'title', ['title', 'jobName', 'name']) ?? '').trim().slice(0, 200)
    if (!title) continue
    const rawTags = it[fm.tags || 'tags']
    const tags = Array.isArray(rawTags)
      ? rawTags.map(String).map(s => s.trim()).filter(Boolean).slice(0, 15)
      : (typeof rawTags === 'string' ? rawTags.split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 15) : [])
    const jdRaw = String(pick(it, 'jdText', ['jdText', 'description', 'content', 'jobDescribe']) ?? '')
    out.push({
      platform: source.platform || 'json-feed',
      externalId: String(pick(it, 'externalId', ['externalId', 'id', 'slug']) ?? '').slice(0, 160),
      title,
      company: String(pick(it, 'company', ['company', 'company_name', 'companyName', 'fullCompanyName']) ?? '').trim().slice(0, 120),
      city: String(pick(it, 'city', ['city', 'location', 'candidate_required_location', 'jobAreaString']) ?? '').trim().slice(0, 60),
      salary: String(pick(it, 'salary', ['salary', 'provideSalaryString', 'salaryStr']) ?? '').trim().slice(0, 60),
      url: String(pick(it, 'url', ['url', 'link', 'jobHref']) ?? '').trim(),
      jdText: stripHtml(jdRaw, 12000),
      tags,
    })
  }
  return filterByTitleInclude(out, source)
}
