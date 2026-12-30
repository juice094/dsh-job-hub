import { join } from 'node:path'
import { homedir } from 'node:os'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createWebBridgeClient, runBridgeFlow, StoppedError } from './bridge.js'

function dayStartMs(ts) {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

const DEFAULT_SAFETY = { paused: false, estop: false, circuitOpen: false, consecutiveFailures: 0 }

export function createExecutor({ store, config = {}, fetchImpl = globalThis.fetch, sleep, now = () => Date.now(), random = Math.random, bridge } = {}) {
  const sleepImpl = sleep ?? (ms => new Promise(r => setTimeout(r, ms)))
  const bridgeClient = bridge ?? createWebBridgeClient({ baseUrl: config.webBridgeUrl || 'http://127.0.0.1:10086', fetchImpl })
  const minIntervalMs = Math.max(0, Number(config.minIntervalMs ?? 45000))
  const jitterMs = Math.max(0, Number(config.jitterMs ?? 30000))
  const dailyLimit = Math.max(1, Number(config.dailyLimit ?? 10))
  const failureThreshold = Math.max(1, Number(config.failureThreshold ?? 3))
  const screenshotDir = config.screenshotDir?.trim() || join(homedir(), '.dsh', 'storages', 'job-hub', 'screenshots')

  const savedSafety = store.getState('executor_safety', DEFAULT_SAFETY)
  const safety = { ...DEFAULT_SAFETY, ...savedSafety }
  let chain = Promise.resolve()
  let runningTaskId = ''
  let activeController = null

  function saveSafety() {
    store.setState('executor_safety', safety)
  }

  function isDryRun() {
    const override = store.getState('dry_run_override', null)
    if (typeof override === 'boolean') return override
    return config.dryRun !== false
  }

  function effectiveSelectors() {
    const custom = store.getState('platform_selectors', {})
    const merged = { ...(config.platformSelectors ?? {}) }
    for (const [k, v] of Object.entries(custom && typeof custom === 'object' ? custom : {})) {
      merged[k] = { ...(merged[k] ?? {}), ...(v ?? {}) }
    }
    return merged
  }

  function getStatus() {
    return {
      dryRun: isDryRun(),
      transport: config.transport || 'webbridge',
      paused: safety.paused,
      estop: safety.estop,
      circuitOpen: safety.circuitOpen,
      consecutiveFailures: safety.consecutiveFailures,
      runningTaskId,
      dailyCount: store.countLiveSucceededSince(dayStartMs(now())),
      dailyLimit,
      minIntervalMs,
      jitterMs,
      failureThreshold,
      platformSelectors: effectiveSelectors(),
    }
  }

  async function interruptibleSleep(ms, shouldStop) {
    let remaining = ms
    while (remaining > 0) {
      if (shouldStop()) throw new StoppedError()
      const slice = Math.min(500, remaining)
      await sleepImpl(slice)
      remaining -= slice
    }
    if (shouldStop()) throw new StoppedError()
  }

  async function executeOne(taskId) {
    const task = store.getTask(taskId)
    if (!task) throw new Error(`task not found: ${taskId}`)
    if (safety.estop || safety.paused || safety.circuitOpen) {
      return { ran: false, reason: 'paused_or_circuit_open', task: store.getTask(taskId) }
    }
    if (task.status !== 'approved' || task.decidedBy !== 'user') {
      store.appendAudit({ event: 'execute_denied', actor: 'executor', jobId: task.jobId, taskId, detail: { reason: 'not_approved_by_user' } })
      return { ran: false, reason: 'task_not_approved_by_user', task }
    }
    const job = store.getJob(task.jobId)
    const effectiveMode = isDryRun() ? 'dry_run' : 'live'

    if (effectiveMode === 'live') {
      if ((config.transport || 'webbridge') === 'cua') {
        const done = store.getTask(taskId)
        return { ran: false, reason: 'cua_agent_required', mode: effectiveMode, task: done, message: '默认通道为 CUA：任务保持「已批准」，请由 DSH 助手用 CUA 执行（停在发送前，绝不自动发送）。' }
      }
      if (store.countLiveSucceededSince(dayStartMs(now())) >= dailyLimit) {
        return { ran: false, reason: 'daily_limit_reached', task }
      }
    }
    if (!store.markTaskRunning(taskId)) {
      return { ran: false, reason: 'task_not_runnable_state', task: store.getTask(taskId) }
    }

    runningTaskId = taskId
    activeController = new AbortController()
    const shouldStop = () => safety.estop || safety.paused || activeController.signal.aborted

    try {
      let result
      if (effectiveMode === 'dry_run') {
        // Pure simulation: zero browser/network calls.
        const steps = ['simulate_open_url', 'simulate_open_chat', 'simulate_fill_greeting', 'hold_before_send']
        for (const s of steps) {
          if (shouldStop()) throw new StoppedError()
          await sleepImpl(1)
        }
        result = { simulated: true, heldBeforeSend: true, steps, plannedUrl: job?.url ?? '', greeting: task.greeting }
      } else {
        const sinceLast = now() - Number(store.getState('last_live_run_time', 0) || 0)
        const waitMs = Math.max(0, minIntervalMs - sinceLast) + Math.floor(random() * jitterMs)
        if (waitMs > 0) await interruptibleSleep(waitMs, shouldStop)
        if (shouldStop()) throw new StoppedError()
        store.setState('last_live_run_time', now())

        const flowResult = await runBridgeFlow({
          bridge: bridgeClient,
          job,
          task,
          selectors: effectiveSelectors()[job?.platform] ?? {},
          screenshotDir,
          shouldStop,
          signal: activeController.signal,
          sleep: (ms) => interruptibleSleep(ms, shouldStop),
        })
        result = { ...flowResult, simulated: false }
      }
      if (shouldStop()) throw new StoppedError()
      const done = store.finishTask(taskId, { ok: true, mode: effectiveMode, result })
      if (safety.consecutiveFailures !== 0) { safety.consecutiveFailures = 0; saveSafety() }
      return { ran: true, mode: effectiveMode, task: done }
    } catch (err) {
      const stopped = Boolean(err?.stopped) || (shouldStop() && err?.name === 'AbortError')
      const safeMsg = String(err?.message ?? err).slice(0, 300)
      const done = store.finishTask(taskId, { ok: false, stopped, mode: effectiveMode, result: { error: safeMsg } })
      if (!stopped) {
        safety.consecutiveFailures += 1
        if (err?.isRiskControl || safety.consecutiveFailures >= failureThreshold) {
          safety.circuitOpen = true
          safety.paused = true
          store.appendAudit({ event: 'circuit_breaker', actor: 'executor', taskId, detail: { reason: err?.isRiskControl ? 'risk_control' : 'consecutive_failures', consecutiveFailures: safety.consecutiveFailures } })
        }
        saveSafety()
      }
      return { ran: true, mode: effectiveMode, task: done }
    } finally {
      runningTaskId = ''
      activeController = null
    }
  }

  function runTask(taskId) {
    const p = chain.then(() => executeOne(taskId), () => executeOne(taskId))
    chain = p.catch(() => {})
    return p
  }

  function control(action, payload = {}, { actor = 'user' } = {}) {
    const USER_ONLY_ACTIONS = new Set(['resume', 'reset_circuit', 'set_dry_run'])
    if (USER_ONLY_ACTIONS.has(action) && actor !== 'user') {
      throw new Error(`control action ${action} requires user actor`)
    }
    switch (action) {
      case 'estop':
        safety.estop = true
        safety.paused = true
        activeController?.abort()
        saveSafety()
        store.appendAudit({ event: 'estop', actor, detail: {} })
        break
      case 'pause':
        safety.paused = true
        activeController?.abort()
        saveSafety()
        store.appendAudit({ event: 'executor_paused', actor, detail: {} })
        break
      case 'resume':
        safety.paused = false
        safety.estop = false
        saveSafety()
        store.appendAudit({ event: 'executor_resumed', actor: 'user', detail: {} })
        break
      case 'reset_circuit':
        safety.circuitOpen = false
        safety.consecutiveFailures = 0
        safety.paused = false
        safety.estop = false
        saveSafety()
        store.appendAudit({ event: 'circuit_reset', actor: 'user', detail: {} })
        break
      case 'set_dry_run':
        store.setState('dry_run_override', Boolean(payload.dryRun))
        store.appendAudit({ event: 'dry_run_changed', actor: 'user', detail: { dryRun: Boolean(payload.dryRun) } })
        break
      default:
        throw new Error(`unknown executor control action: ${action}`)
    }
    return getStatus()
  }

  function savePlatformSelectors(selectors) {
    if (!selectors || typeof selectors !== 'object' || Array.isArray(selectors)) throw new Error('platformSelectors must be an object')
    store.setState('platform_selectors', selectors)
    store.appendAudit({ event: 'platform_selectors_updated', actor: 'user', detail: { platforms: Object.keys(selectors).slice(0, 20) } })
    return effectiveSelectors()
  }

  // Whitelisted screenshot read by taskId (no filesystem path from caller).
  function readTaskScreenshot(taskId) {
    const task = store.getTask(taskId)
    const file = task?.result?.screenshotPath
    if (!file) return null
    const root = resolve(screenshotDir)
    const abs = resolve(String(file))
    if (!abs.startsWith(root + '\\') && !abs.startsWith(root + '/')) return null
    try { return readFileSync(abs) } catch { return null }
  }

  function healthCheck() {
    if ((config.transport || 'webbridge') !== 'webbridge') {
      return Promise.resolve({ ok: false, running: false, extensionConnected: false, error: 'transport not enabled' })
    }
    return bridgeClient.healthCheck()
  }

  return { getStatus, runTask, control, savePlatformSelectors, readTaskScreenshot, healthCheck }
}
