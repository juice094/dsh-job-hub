// Human-in-the-loop on-demand JD detail enrichment via CDP isolated monitor browser.
// Anti-risk: strict domain whitelist, max 5 jobs per batch, serial navigation, polite interval, halt immediately on risk wall.

import { createCdpMonitorBridge } from '../collector/cdp-bridge.js'
import { detailPlatformFromUrl, buildDetailExtractScript, parseDetailResult } from './detail-extract.js'

const sleepDefault = (ms) => new Promise(r => setTimeout(r, ms))

const STATE_MESSAGES = {
  blocked: '出现风控/安全验证，已立即停止本批补全，请稍后或人工处理验证',
  closed: '岗位页面显示已关闭或已下架',
  login_wall: '详情页要求登录后查看，请先在隔离监控浏览器窗口中登录该平台',
  no_jd: '详情页未找到足够的 JD 正文（页面结构可能变化或需登录）',
  no_supported_url: '岗位缺少受支持平台（51job/智联/猎聘/应届生/Boss）的详情 URL',
  error: '详情读取脚本执行异常',
}

export function createDetailEnricher({ store, bridge = null, cdpPort = 9333, sleep = sleepDefault, intervalMs = 5500, maxBatch = 5 } = {}) {
  const cdp = bridge || createCdpMonitorBridge({ port: Number(cdpPort) > 0 ? Number(cdpPort) : 9333, timeoutMs: 20000 })

  async function enrichOne(jobId, { profile = {}, actor = 'user' } = {}) {
    const job = store.getJob(String(jobId || ''))
    if (!job) return { ok: false, jobId: String(jobId || ''), reason: 'not_found', message: '岗位不存在' }
    const platformKey = detailPlatformFromUrl(job.url)
    if (!platformKey) {
      return { ok: false, jobId: job.id, title: job.title, reason: 'no_supported_url', message: STATE_MESSAGES.no_supported_url }
    }
    const sess = `detail-enrich-${job.id.replace(/[^a-z0-9-]/gi, '').slice(0, 40)}`
    try {
      await cdp.command('navigate', { url: job.url, newTab: true }, undefined, sess)
      await sleep(1800) // extra settle beyond load event for client-rendered detail bodies
      const raw = await cdp.command('evaluate', { code: buildDetailExtractScript(platformKey) }, undefined, sess)
      const parsed = parseDetailResult(raw)
      if (parsed.state !== 'ok') {
        return { ok: false, jobId: job.id, title: job.title, reason: parsed.state, halt: parsed.state === 'blocked', message: STATE_MESSAGES[parsed.state] || parsed.error || parsed.state }
      }
      const updated = store.updateJobDetail(job.id, parsed, { profile, actor })
      return { ok: true, jobId: job.id, title: updated.title, jdLen: updated.jdText.length, workYear: updated.workYear, degree: updated.degree }
    } catch (err) {
      return { ok: false, jobId: job.id, title: job.title, reason: 'error', message: String(err?.message || err).slice(0, 160) }
    } finally {
      try { await cdp.command('close_session', {}, undefined, sess) } catch { /* ignore close errors */ }
    }
  }

  async function enrichBatch(jobIds = [], { profile = {}, actor = 'user', max = maxBatch } = {}) {
    const ids = [...new Set((Array.isArray(jobIds) ? jobIds : []).map(String).filter(Boolean))].slice(0, max)
    const results = []
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) await sleep(intervalMs)
      const r = await enrichOne(ids[i], { profile, actor })
      results.push(r)
      if (r.halt) return { ok: false, halted: true, haltReason: r.reason, message: r.message, requested: ids.length, succeeded: results.filter(x => x.ok).length, results }
    }
    return { ok: true, requested: ids.length, succeeded: results.filter(x => x.ok).length, results }
  }

  return { enrichOne, enrichBatch }
}
