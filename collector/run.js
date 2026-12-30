import { randomUUID } from 'node:crypto'
import { parseRss, parseHtmlJobs, parseJsonJobs } from './parse.js'
import { sanitizeHttpUrl } from '../lib/redact.js'

const MAX_BODY_CHARS = 10 * 1024 * 1024

function validTitleInclude(raw) {
  const pat = String(raw ?? '').trim().slice(0, 200)
  if (!pat) return ''
  try { new RegExp(pat, 'i'); return pat } catch { return '' }
}

export function normalizeSources(list) {
  if (!Array.isArray(list)) throw new Error('sources must be an array')
  const out = []
  const ids = new Set()
  for (const raw of list.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue
    const url = sanitizeHttpUrl(raw.url)
    const kind = raw.kind === 'html' ? 'html' : raw.kind === 'json' ? 'json' : 'rss'
    const name = String(raw.name ?? '').trim().slice(0, 80) || url
    let id = String(raw.id ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40)
    if (!id || ids.has(id)) id = `src-${randomUUID().slice(0, 8)}`
    ids.add(id)
    out.push({
      id,
      name,
      kind,
      url,
      platform: String(raw.platform ?? (kind === 'rss' ? 'rss' : kind === 'json' ? 'json-feed' : 'official')).trim().slice(0, 40) || 'rss',
      enabled: raw.enabled !== false,
      linkPattern: String(raw.linkPattern ?? '').trim().slice(0, 200),
      itemsKey: String(raw.itemsKey ?? 'jobs').trim().slice(0, 60),
      fieldMap: raw.fieldMap && typeof raw.fieldMap === 'object' && !Array.isArray(raw.fieldMap) ? raw.fieldMap : {},
      titleInclude: validTitleInclude(raw.titleInclude),
      minIntervalMs: Number.isFinite(Number(raw.minIntervalMs)) && Number(raw.minIntervalMs) >= 0 ? Number(raw.minIntervalMs) : undefined,
    })
  }
  return out
}

export function createCollector({ store, getProfile = () => ({}), fetchImpl = globalThis.fetch, now = () => Date.now(), config = {} }) {
  const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 15000
  const defaultMinIntervalMs = Number(config.minIntervalMs) >= 0 ? Number(config.minIntervalMs) : 60000
  const maxItems = Number(config.maxItemsPerRun) > 0 ? Number(config.maxItemsPerRun) : 100
  const lastFetch = new Map()

  function listSources() {
    return store.getState('sources', null) ?? normalizeSources(config.sources ?? [])
  }

  function saveSources(list) {
    const normalized = normalizeSources(list)
    store.setState('sources', normalized)
    store.appendAudit({ event: 'sources_updated', actor: 'user', detail: { count: normalized.length } })
    return normalized
  }

  function healthMap() {
    return store.getState('source_health', {})
  }

  function recordHealth(sourceId, patch) {
    store.setState('source_health', { ...healthMap(), [sourceId]: { ...patch, lastRunTime: now() } })
  }

  async function fetchText(url, accept) {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept, 'user-agent': 'dsh-job-hub/0.1 (local read-only job monitor)' },
    })
    const len = Number(res.headers?.get?.('content-length') ?? 0)
    if (len > MAX_BODY_CHARS) throw new Error('response body too large')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    if (text.length > MAX_BODY_CHARS) throw new Error('response body too large')
    return text
  }

  async function collectSource(sourceId, { force = false } = {}) {
    const source = listSources().find(s => s.id === sourceId)
    if (!source) throw new Error(`source not found: ${sourceId}`)
    if (!source.enabled && !force) return { ok: true, skipped: true, sourceId, reason: 'disabled' }
    const interval = typeof source.minIntervalMs === 'number' && Number.isFinite(source.minIntervalMs) ? source.minIntervalMs : defaultMinIntervalMs
    const prev = lastFetch.get(sourceId) ?? 0
    if (!force && interval > 0 && lastFetch.has(sourceId) && now() - prev < interval) {
      return { ok: true, skipped: true, sourceId, reason: 'rate_limited', nextInMs: Math.max(0, interval - (now() - prev)) }
    }
    lastFetch.set(sourceId, now())
    try {
      const accept = source.kind === 'rss'
        ? 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*'
        : source.kind === 'json'
          ? 'application/json, */*'
          : 'text/html,application/xhtml+xml,*/*'
      const text = await fetchText(source.url, accept)
      const parsed = source.kind === 'rss'
        ? parseRss(text, source)
        : source.kind === 'json'
          ? parseJsonJobs(text, source)
          : parseHtmlJobs(text, source.url, source).jobs
      if ((source.kind === 'html' || source.kind === 'json') && parsed.length === 0) {
        throw new Error(source.kind === 'json'
          ? `JSON 源未在「${source.itemsKey || 'jobs'}」字段下解析到岗位（可配置 itemsKey 或手动导入）`
          : '未提取到 JobPosting 结构化岗位；可配置 linkPattern 或改用页面手动导入')
      }
      const capped = parsed.slice(0, maxItems)
      const r = store.upsertJobs(capped, { profile: getProfile(), source: source.id })
      const summary = { ok: true, sourceId, fetched: capped.length, inserted: r.inserted, updated: r.updated, duplicates: r.duplicates, invalid: r.invalid }
      recordHealth(sourceId, summary)
      return summary
    } catch (err) {
      const message = String(err?.message ?? err).slice(0, 300)
      recordHealth(sourceId, { ok: false, error: message })
      store.appendAudit({ event: 'collect_failed', actor: 'system', detail: { sourceId, error: message } })
      return { ok: false, sourceId, error: message }
    }
  }

  async function collectAll({ force = false } = {}) {
    const sources = listSources().filter(s => s.enabled)
    const results = []
    for (const s of sources) results.push(await collectSource(s.id, { force }))
    return results
  }

  function importItems(items, { platform = '', actor = 'user' } = {}) {
    if (!Array.isArray(items)) throw new Error('items must be an array')
    const tagged = items.slice(0, 500).map(it => ({ ...it, platform: platform || it?.platform || 'manual' }))
    const r = store.upsertJobs(tagged, { profile: getProfile(), source: `import:${platform || 'mixed'}` })
    store.appendAudit({ event: 'manual_import', actor, detail: { inserted: r.inserted, duplicates: r.duplicates } })
    return r
  }

  return { listSources, saveSources, collectSource, collectAll, importItems }
}
