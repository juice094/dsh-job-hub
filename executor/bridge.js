// Browser bridge adapters. v1 implements WebBridge (HTTP daemon on 127.0.0.1:10086);
// CUA transport name is reserved and reports an explicit unsupported error until enabled.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export class StoppedError extends Error {
  constructor(message = 'stopped by user') {
    super(message)
    this.stopped = true
  }
}

export class RiskControlError extends Error {
  constructor(message) {
    super(message)
    this.isRiskControl = true
  }
}

function combineSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export function createWebBridgeClient({ baseUrl = 'http://127.0.0.1:10086', fetchImpl = globalThis.fetch, timeoutMs = 30000 } = {}) {
  const origin = baseUrl.replace(/\/+$/, '')
  const session = 'dsh-job-hub'

  async function command(action, args = {}, signal, sessionOverride) {
    const res = await fetchImpl(`${origin}/command`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, args, session: sessionOverride || session }),
      signal: combineSignal(signal, timeoutMs),
    })
    if (!res.ok) throw new Error(`WebBridge HTTP ${res.status} on ${action}`)
    const body = await res.json()
    if (body?.error || body?.ok === false) {
      const detail = typeof body.error === 'string' ? body.error : (body.error?.message ?? body.message ?? 'command failed')
      throw new Error(`WebBridge ${action} failed: ${String(detail).slice(0, 200)}`)
    }
    return body?.data ?? body
  }

  async function healthCheck() {
    try {
      const res = await fetchImpl(`${origin}/status`, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) return { ok: false, running: false, extensionConnected: false, error: `HTTP ${res.status}` }
      const j = await res.json()
      return { ok: Boolean(j?.running && j?.extension_connected), running: Boolean(j?.running), extensionConnected: Boolean(j?.extension_connected), version: j?.version ?? '' }
    } catch (err) {
      return { ok: false, running: false, extensionConnected: false, error: String(err?.message ?? err).slice(0, 160) }
    }
  }

  return { command, healthCheck, origin }
}

export function assertSafeOpenChatSelector(selector) {
  if (/send|发送|提交申请/i.test(String(selector))) {
    throw new Error('openChatButton selector must not target send/submit')
  }
}

export function saveBase64Png(base64, screenshotDir, taskId) {
  const safeId = String(taskId).replace(/[^a-zA-Z0-9-]/g, '')
  if (!safeId) throw new Error('invalid task id for screenshot')
  const root = resolve(screenshotDir)
  const filePath = resolve(root, `${safeId}.png`)
  if (!filePath.startsWith(root + sep)) throw new Error('screenshot path escape')
  const bytes = Buffer.from(String(base64), 'base64')
  if (bytes.length === 0 || bytes.length > 25 * 1024 * 1024) throw new Error('invalid screenshot size')
  mkdirSync(root, { recursive: true })
  writeFileSync(filePath, bytes)
  return filePath
}

export async function runBridgeFlow({ bridge, job, task, selectors = {}, screenshotDir, shouldStop, signal, sleep = (ms) => new Promise(r => setTimeout(r, ms)), settleMs = 800 }) {
  const steps = []
  const step = async (name, fn) => {
    if (shouldStop()) throw new StoppedError()
    steps.push(name)
    return fn()
  }

  const health = await step('health_check', () => bridge.healthCheck())
  if (!health.ok) throw new Error('WebBridge 未就绪：请启动 daemon 并确认浏览器扩展已连接')

  if (!job.url) throw new Error('岗位缺少 URL，无法打开浏览器')
  await step('navigate', () => bridge.command('navigate', { url: job.url, newTab: true }, signal))
  await sleep(settleMs)

  // Bounded page check for risk-control/captcha banners and closed jobs (never fetch full page tree).
  await step('risk_probe', async () => {
    const probe = await bridge.command('evaluate', {
      code: 'JSON.stringify({title:String(document.title||"").slice(0,120),risk:/安全验证|人机验证|滑动验证|滑块验证/.test(String(document.title||"")+" "+(document.body?document.body.innerText.slice(0,600):"")),closed:/职位已关闭|职位已下架|岗位已关闭|访问的页面不存在/.test(String(document.title||"")+" "+(document.body?document.body.innerText.slice(0,600):""))})',
    }, signal).catch(() => null)
    const raw = probe?.result ?? probe?.value ?? probe
    let parsed = raw
    if (typeof raw === 'string') { try { parsed = JSON.parse(raw) } catch { parsed = null } }
    if (parsed && parsed.risk === true) {
      throw new RiskControlError('检测到页面验证/风控提示，已停止并触发熔断保护')
    }
    if (parsed && parsed.closed === true) {
      throw new Error('岗位已关闭或页面不存在（未触发风控熔断）')
    }
  })

  const openChatButton = String(selectors.openChatButton ?? '').trim()
  const chatInput = String(selectors.chatInput ?? '').trim()
  let greetingFilled = false
  let openChatError = ''
  let fillError = ''

  // Open/fill are best-effort after risk check: if Boss shows a non-editable preset greeting popup
  // or chat already exists, leave page open for the human and capture screenshot instead of failing blind.
  if (openChatButton) {
    assertSafeOpenChatSelector(openChatButton)
    try {
      await step('open_chat', () => bridge.command('click', { selector: openChatButton }, signal))
      await sleep(settleMs)
    } catch (err) {
      if (err?.stopped || shouldStop()) throw err
      openChatError = String(err?.message ?? err).slice(0, 160)
    }
  }
  if (chatInput && !shouldStop()) {
    try {
      await step('fill_greeting', () => bridge.command('fill', { selector: chatInput, value: task.greeting }, signal))
      greetingFilled = true
    } catch (err) {
      if (err?.stopped || shouldStop()) throw err
      fillError = String(err?.message ?? err).slice(0, 160)
    }
  }

  // Never click send/submit or preset-greeting confirm. Capture evidence and hold for the user.
  let screenshotPath = ''
  let screenshotError = ''
  await step('screenshot_hold', async () => {
    try {
      const shot = await bridge.command('screenshot', { format: 'png' }, signal)
      const b64 = shot?.data?.data ?? shot?.data ?? null
      if (typeof b64 !== 'string' || !b64) throw new Error('screenshot payload missing')
      screenshotPath = saveBase64Png(b64, screenshotDir, task.id)
    } catch (err) {
      screenshotError = String(err?.message ?? err).slice(0, 200)
    }
  })

  return {
    heldBeforeSend: true, greetingFilled,
    ...(openChatError ? { openChatError } : {}),
    ...(fillError ? { fillError } : {}),
    ...(screenshotPath ? { screenshotPath } : {}),
    ...(screenshotError ? { screenshotError } : {}),
    steps, finalUrl: job.url,
  }
}

export const CUA_PLACEHOLDER = {
  transport: 'cua',
  note: 'CUA adapter interface reserved; not enabled in v1. Use transport=webbridge.',
}
