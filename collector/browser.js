// Browser-context read-only platform monitors driven via WebBridge.
// Anti-risk design (intentionally stricter than reference crawlers):
// - Single serial monitor run, 1 host tab in isolated session, closed afterwards.
// - Default 1 page (hard cap 2 pages); NO 50-page probing or detail-page fan-out.
// - Fail-closed risk grading: L3 cooldown 2h, L2 cooldown 30m; normal runs never bypass cooldown.

import { randomUUID } from 'node:crypto'
import { PLATFORM_CATALOG, resolveCityCode, buildHostUrl, buildDomScript, buildApiKickoffScript, POLL_API_SCRIPT, parseDomResult, parseApiOut, cleanExtraParams } from './platforms.js'
import { parsePublishTs } from '../lib/text-parse.js'

const L3_COOLDOWN_MS = 2 * 60 * 60 * 1000
const L2_COOLDOWN_MS = 30 * 60 * 1000

export function normalizeMonitors(list) {
  if (!Array.isArray(list)) throw new Error('monitors must be an array')
  const out = []
  for (const raw of list.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue
    const kind = String(raw.kind ?? '')
    const meta = PLATFORM_CATALOG.find(p => p.kind === kind)
    if (!meta) throw new Error(`unsupported monitor platform: ${kind}`)
    const keyword = String(raw.keyword ?? '').trim().slice(0, 50)
    if (!keyword) throw new Error('monitor keyword is required')
    const cityCode = resolveCityCode(kind, raw.cityCode || raw.city)
    const pages = Math.min(2, Math.max(1, Math.trunc(Number(raw.pages) || 1)))
    out.push({
      id: String(raw.id || '').trim() || randomUUID().slice(0, 8),
      name: String(raw.name || `${meta.label}·${keyword}`).trim().slice(0, 80),
      kind,
      keyword,
      city: String(raw.city || Object.keys(meta.cities).find(k => meta.cities[k] === cityCode) || '').trim().slice(0, 30),
      cityCode,
      pages,
      enabled: raw.enabled !== false,
      extraParams: cleanExtraParams(raw.extraParams),
      degreeAllow: validRegexText(raw.degreeAllow),
      workYearAllow: validRegexText(raw.workYearAllow),
      workTypeAllow: validRegexText(raw.workTypeAllow),
      maxPublishAgeDays: Math.min(365, Math.max(0, Math.round(Number(raw.maxPublishAgeDays) || 0))),
    })
  }
  return out
}

function validRegexText(raw) {
  const s = String(raw ?? '').trim().slice(0, 100)
  if (!s) return ''
  try { new RegExp(s, 'i'); return s } catch { return '' }
}

// Pre-upsert guard on structured degree/workYear fields returned by platform APIs (drops off-target items).
export function filterMonitorItems(items, monitor = {}, nowMs = Date.now()) {
  if (!Array.isArray(items)) return []
  const degRe = monitor.degreeAllow ? new RegExp(monitor.degreeAllow, 'i') : null
  const wyRe = monitor.workYearAllow ? new RegExp(monitor.workYearAllow, 'i') : null
  const wtRe = monitor.workTypeAllow ? new RegExp(monitor.workTypeAllow, 'i') : null
  const maxDays = Number(monitor.maxPublishAgeDays) > 0 ? Number(monitor.maxPublishAgeDays) : 0
  if (!degRe && !wyRe && !wtRe && !maxDays) return items
  return items.filter(it => {
    if (degRe && it.degree !== undefined && !degRe.test(String(it.degree || ''))) return false
    if (wyRe && it.workYear !== undefined && !wyRe.test(String(it.workYear || ''))) return false
    if (wtRe && it.workType !== undefined && !wtRe.test(String(it.workType || ''))) return false
    if (maxDays && it.publishTime) {
      const ts = parsePublishTs(it.publishTime)
      if (ts > 0 && nowMs - ts > maxDays * 86400000) return false
    }
    return true
  })
}

export function createBrowserMonitorRunner({ store, getProfile = () => ({}), bridge, now = () => Date.now(), sleep = (ms) => new Promise(r => setTimeout(r, ms)), config = {} }) {
  const readyTimeoutMs = Number(config.readyTimeoutMs) > 0 ? Number(config.readyTimeoutMs) : 20000
  const fetchTimeoutMs = Number(config.fetchTimeoutMs) > 0 ? Number(config.fetchTimeoutMs) : 20000
  const pollMs = Number(config.pollIntervalMs) > 0 ? Number(config.pollIntervalMs) : 800
  const defaultMinIntervalMs = Number(config.monitorMinIntervalMs) > 0 ? Number(config.monitorMinIntervalMs) : 10 * 60 * 1000
  const sessionPrefix = 'dsh-job-hub-collect'

  function listMonitors() {
    return store.getState('monitors', null) ?? normalizeMonitors(config.monitors ?? [])
  }

  function saveMonitors(list) {
    const normalized = normalizeMonitors(list)
    store.setState('monitors', normalized)
    store.appendAudit({ event: 'monitors_updated', actor: 'user', detail: { count: normalized.length } })
    return normalized
  }

  function cooldowns() {
    return store.getState('platform_cooldown', {})
  }

  function clearCooldown(kind) {
    const next = { ...cooldowns() }
    delete next[kind]
    store.setState('platform_cooldown', next)
    store.appendAudit({ event: 'monitor_cooldown_cleared', actor: 'user', detail: { kind } })
    return next
  }

  async function runMonitor(monitorId, { force = false } = {}) {
    const monitor = listMonitors().find(m => m.id === monitorId)
    if (!monitor) throw new Error(`monitor not found: ${monitorId}`)
    const kind = monitor.kind
    const cd = cooldowns()[kind]
    if (cd && Number(cd.until) > now()) {
      return { ok: false, skipped: true, monitorId, reason: 'platform_cooldown', level: cd.level, message: `平台风控冷却中，至 ${new Date(Number(cd.until)).toLocaleTimeString()} 后自动恢复（也可人工确认无异常后解除）` }
    }

    const lastMap = store.getState('monitor_last_run', {})
    const minInterval = defaultMinIntervalMs
    if (!force && now() - Number(lastMap[monitor.id] || 0) < minInterval) {
      return { ok: true, skipped: true, monitorId, reason: 'rate_limited', nextInMs: minInterval - (now() - Number(lastMap[monitor.id] || 0)) }
    }

    if (!bridge) return { ok: false, monitorId, error: '未配置 WebBridge' }
    const health = await bridge.healthCheck()
    if (!health.ok) {
      return { ok: false, monitorId, reason: 'bridge_offline', error: 'WebBridge daemon 未启动或浏览器扩展未连接（不会计入平台冷却）' }
    }

    store.setState('monitor_last_run', { ...lastMap, [monitor.id]: now() })
    const session = `${sessionPrefix}-${monitor.id.replace(/[^a-z0-9-]/gi, '')}`
    const call = async (action, args = {}) => bridge.command(action, args, undefined, session)

    const healthOf = []
    const finish = (summary) => {
      const map = store.getState('monitor_health', {})
      store.setState('monitor_health', { ...map, [monitor.id]: { ...summary, lastRunTime: now() } })
      store.appendAudit({ event: 'monitor_run', actor: 'system', detail: { monitorId: monitor.id, kind, ...summary } })
      return summary
    }

    try {
      const meta = PLATFORM_CATALOG.find(p => p.kind === kind)
      const totalAcc = { ok: true, monitorId, fetched: 0, inserted: 0, updated: 0, duplicates: 0, total: 0, pages: 0 }

      for (let page = 1; page <= monitor.pages; page++) {
        const hostUrl = buildHostUrl(kind, { keyword: monitor.keyword, cityCode: monitor.cityCode, page, extraParams: monitor.extraParams })
        await call('navigate', { url: hostUrl, newTab: page === 1 })
        if (page === 1) await sleep(1500)

        if (meta.mode === 'dom') {
          const deadline = now() + readyTimeoutMs
          let parsed = { state: 'waiting' }
          while (now() < deadline) {
            const raw = await call('evaluate', { code: buildDomScript(kind, { page }) })
            parsed = parseDomResult(kind, raw)
            if (parsed.state !== 'waiting') break
            await sleep(pollMs)
          }
          healthOf.push(page)
          if (parsed.state === 'waiting') throw Object.assign(new Error('等待列表渲染超时'), { level: 2 })
          if (parsed.state === 'blocked') {
            const level = parsed.level || 2
            const until = now() + (level >= 3 ? L3_COOLDOWN_MS : L2_COOLDOWN_MS)
            store.setState('platform_cooldown', { ...cooldowns(), [kind]: { level, until, reason: parsed.message, monitorId } })
            store.appendAudit({ event: 'monitor_cooldown_set', actor: 'system', detail: { kind, level, reason: parsed.message } })
            return finish({ ok: false, monitorId, blocked: true, level, error: parsed.message })
          }
          if (parsed.items.length > 0) {
            const kept = filterMonitorItems(parsed.items, monitor)
            const r = kept.length ? store.upsertJobs(kept, { profile: getProfile(), source: `monitor:${monitor.id}:p${page}` }) : { inserted: 0, updated: 0, duplicates: 0 }
            totalAcc.fetched += parsed.items.length
            totalAcc.filtered = (totalAcc.filtered || 0) + (parsed.items.length - kept.length)
            totalAcc.inserted += r.inserted
            totalAcc.updated += r.updated
            totalAcc.duplicates += r.duplicates
            totalAcc.total = parsed.total || totalAcc.fetched
          } else {
            totalAcc.total = totalAcc.total || 0
          }
          totalAcc.pages += 1
        } else {
          await call('evaluate', { code: buildApiKickoffScript(kind, { keyword: monitor.keyword, cityCode: monitor.cityCode, page, extraParams: monitor.extraParams }) })
          const deadline = now() + fetchTimeoutMs
          let parsed = { state: 'waiting' }
          while (now() < deadline) {
            await sleep(pollMs)
            const raw = await call('evaluate', { code: POLL_API_SCRIPT })
            parsed = parseApiOut(kind, raw)
            if (parsed.state !== 'waiting') break
          }
          if (parsed.state === 'waiting') throw Object.assign(new Error('页面内接口请求超时'), { level: 2 })
          if (parsed.state === 'blocked') {
            const level = parsed.level || 2
            const until = now() + (level >= 3 ? L3_COOLDOWN_MS : L2_COOLDOWN_MS)
            store.setState('platform_cooldown', { ...cooldowns(), [kind]: { level, until, reason: parsed.message, monitorId } })
            store.appendAudit({ event: 'monitor_cooldown_set', actor: 'system', detail: { kind, level, reason: parsed.message } })
            return finish({ ok: false, monitorId, blocked: true, level, error: parsed.message })
          }
          if (parsed.items.length > 0) {
            const kept = filterMonitorItems(parsed.items, monitor)
            const r = kept.length ? store.upsertJobs(kept, { profile: getProfile(), source: `monitor:${monitor.id}:p${page}` }) : { inserted: 0, updated: 0, duplicates: 0 }
            totalAcc.fetched += parsed.items.length
            totalAcc.filtered = (totalAcc.filtered || 0) + (parsed.items.length - kept.length)
            totalAcc.inserted += r.inserted
            totalAcc.updated += r.updated
            totalAcc.duplicates += r.duplicates
            totalAcc.total = parsed.total || totalAcc.fetched
          }
          totalAcc.pages += 1
        }

        if (page < monitor.pages) await sleep(10000) // polite pause between pages
      }

      return finish(totalAcc)
    } catch (err) {
      const level = err?.level || 2
      const message = String(err?.message ?? err).slice(0, 240)
      const until = now() + (level >= 3 ? L3_COOLDOWN_MS : L2_COOLDOWN_MS)
      store.setState('platform_cooldown', { ...cooldowns(), [kind]: { level, until, reason: message, monitorId } })
      return finish({ ok: false, monitorId, blocked: true, level, error: message })
    } finally {
      // Close only tabs owned by this monitor's isolated session.
      try { await call('close_session', {}) } catch { /* ignore close errors */ }
    }
  }

  async function runEnabledMonitors({ force = false } = {}) {
    const results = []
    for (const m of listMonitors().filter(x => x.enabled)) {
      results.push(await runMonitor(m.id, { force }))
    }
    return results
  }

  return { listMonitors, saveMonitors, runMonitor, runEnabledMonitors, clearCooldown }
}
