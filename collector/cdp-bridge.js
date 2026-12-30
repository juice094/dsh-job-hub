// Loopback-only Chrome DevTools Protocol bridge for read-only browser monitors.
// Drives a dedicated isolated Edge profile (--user-data-dir separate from user's daily browser)
// exposing the same { healthCheck, command } contract as the legacy WebBridge client.

import { existsSync, mkdirSync } from 'node:fs'
import { spawn as defaultSpawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

const sleepDefault = (ms) => new Promise(r => setTimeout(r, ms))

function resolveEdgeExe(explicit = '') {
  if (explicit && existsSync(explicit)) return explicit
  const env = process.env
  const candidates = [
    env['ProgramFiles(x86)'] && `${env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    env.ProgramFiles && `${env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ].filter(Boolean)
  return candidates.find(p => existsSync(p)) || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
}

export function createCdpMonitorBridge(options = {}) {
  const host = '127.0.0.1' // hardcoded loopback only; never expose CDP on LAN
  const port = Number(options.port) > 0 ? Number(options.port) : 9333
  const origin = `http://${host}:${port}`
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const WebSocketImpl = options.WebSocketImpl || globalThis.WebSocket
  const spawnImpl = options.spawnImpl || defaultSpawn
  const sleep = options.sleep || sleepDefault
  const profileDir = options.profileDir || join(homedir(), '.dsh', 'storages', 'job-hub', 'edge-monitor-profile')

  async function versionInfo(timeout = 2500) {
    const res = await fetchImpl(`${origin}/json/version`, { signal: AbortSignal.timeout(timeout) })
    if (!res.ok) throw new Error(`CDP HTTP ${res.status}`)
    return res.json()
  }

  async function ensureBrowser() {
    try { return await versionInfo(2000) } catch { /* not running yet */ }
    mkdirSync(profileDir, { recursive: true })
    const exe = resolveEdgeExe(options.edgeExePath || '')
    const child = spawnImpl(exe, [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-session-crashed-bubble',
      '--hide-crash-restore-bubble',
      'about:blank',
    ], { detached: true, stdio: 'ignore' })
    if (child && typeof child.unref === 'function') child.unref()

    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      await sleep(500)
      try { return await versionInfo(2000) } catch { /* keep polling */ }
    }
    throw new Error(`隔离监控浏览器启动超时（端口 ${port}）`)
  }

  async function healthCheck() {
    try {
      const v = await ensureBrowser()
      return { ok: true, running: true, extensionConnected: true, transport: 'cdp', port, browser: String(v?.Browser || '') }
    } catch (err) {
      return { ok: false, running: false, extensionConnected: false, transport: 'cdp', error: String(err?.message ?? err).slice(0, 160) }
    }
  }

  // One dedicated page target per monitor session name.
  const sessions = new Map()

  function attachWs(sess, wsUrl) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocketImpl(wsUrl)
      const timer = setTimeout(() => reject(new Error('CDP WebSocket 连接超时')), 8000)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        sess.ws = ws
        resolve()
      }, { once: true })
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket 连接失败')) }, { once: true })
      ws.addEventListener('close', () => { if (sess.ws === ws) sess.ws = null }, { once: true })
      ws.addEventListener('message', (ev) => {
        let msg
        try { msg = JSON.parse(String(ev.data)) } catch { return }
        if (msg?.method === 'Page.loadEventFired' && typeof sess.onLoad === 'function') sess.onLoad()
        if (msg?.id && sess.pending.has(msg.id)) {
          const p = sess.pending.get(msg.id)
          sess.pending.delete(msg.id)
          clearTimeout(p.timer)
          if (msg.error) p.reject(new Error(String(msg.error.message || 'CDP error').slice(0, 160)))
          else p.resolve(msg.result || {})
        }
      })
    })
  }

  function sendCmd(sess, method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!sess.ws || sess.ws.readyState !== 1) return reject(new Error('CDP 会话未连接'))
      const id = sess.nextId++
      const timer = setTimeout(() => {
        if (sess.pending.has(id)) { sess.pending.delete(id); reject(new Error(`CDP ${method} 超时`)) }
      }, timeoutMs)
      sess.pending.set(id, { resolve, reject, timer })
      try { sess.ws.send(JSON.stringify({ id, method, params })) } catch (e) { sess.pending.delete(id); clearTimeout(timer); reject(e) }
    })
  }

  async function connectSession(sessionName) {
    const key = String(sessionName || 'default')
    const existing = sessions.get(key)
    if (existing?.ws && existing.ws.readyState === 1) return existing
    if (existing) sessions.delete(key)

    const res = await fetchImpl(`${origin}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`CDP /json/new HTTP ${res.status}`)
    const t = await res.json()
    if (!t?.webSocketDebuggerUrl || !t?.id) throw new Error('CDP 新标签页缺少调试地址')
    const sess = { targetId: String(t.id), ws: null, pending: new Map(), nextId: 1 }
    await attachWs(sess, t.webSocketDebuggerUrl)
    sessions.set(key, sess)
    return sess
  }

  async function closeSession(sessionName) {
    const key = String(sessionName || 'default')
    const sess = sessions.get(key)
    sessions.delete(key)
    if (!sess) return { ok: true }
    try {
      if (sess.ws && sess.ws.readyState === 1) await sendCmd(sess, 'Page.close')
    } catch { /* ignore close errors */ }
    try { sess.ws?.close() } catch { /* ignore */ }
    return { ok: true }
  }

  async function command(action, args = {}, _signal, sessionName = 'default') {
    if (action === 'close_session') return closeSession(sessionName)
    await ensureBrowser()
    const sess = await connectSession(sessionName)

    if (action === 'navigate') {
      await sendCmd(sess, 'Page.enable')
      const loaded = new Promise(resolve => {
        const timer = setTimeout(() => { sess.onLoad = null; resolve(false) }, 10000)
        sess.onLoad = () => { clearTimeout(timer); sess.onLoad = null; resolve(true) }
      })
      await sendCmd(sess, 'Page.navigate', { url: String(args.url || 'about:blank') })
      await loaded
      return { ok: true }
    }
    if (action === 'evaluate') {
      const r = await sendCmd(sess, 'Runtime.evaluate', { expression: String(args.code || ''), returnByValue: true, awaitPromise: false })
      if (r?.exceptionDetails) {
        // Transient execution-context teardown during page navigation: report waiting so poller retries.
        return JSON.stringify({ done: false, state: 'waiting', cards: [] })
      }
      const val = r?.result?.value
      return typeof val === 'string' ? val : JSON.stringify(val ?? null)
    }
    throw new Error(`CDP bridge 不支持的动作: ${action}`)
  }

  return { command, healthCheck, origin, _sessions: sessions }
}
