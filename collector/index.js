// Cordis row: dsh-job-hub/collector — read-only RSS/HTML + browser-context platform monitors.

import z from '@deepseek-ai/schemastery'
import { createCollector } from './run.js'
import { createBrowserMonitorRunner } from './browser.js'
import { createWebBridgeClient } from '../executor/bridge.js'
import { createCdpMonitorBridge } from './cdp-bridge.js'
import { catalogMeta } from './platforms.js'

export const name = 'job-hub-collector'
export const inject = ['jobHubStore']
export const Config = z.object({
  timeoutMs: z.number().default(15000),
  minIntervalMs: z.number().default(60000),
  maxItemsPerRun: z.number().default(100),
  webBridgeUrl: z.string().default('http://127.0.0.1:10086'),
  monitorTransport: z.string().default('webbridge'), // 'webbridge' | 'cdp'
  cdpPort: z.number().default(9333),
  cdpProfileDir: z.string().default(''),
  monitorMinIntervalMs: z.number().default(600000),
  sources: z.array(z.any()).default([]),
  monitors: z.array(z.any()).default([]),
})

export function apply(ctx, config = {}) {
  const store = ctx.jobHubStore
  const base = createCollector({
    store,
    getProfile: () => store.getState('profile', {}),
    config,
  })
  const bridge = config.monitorTransport === 'cdp'
    ? createCdpMonitorBridge({ port: config.cdpPort, profileDir: config.cdpProfileDir, timeoutMs: config.fetchTimeoutMs || 20000 })
    : createWebBridgeClient({ baseUrl: config.webBridgeUrl || 'http://127.0.0.1:10086' })
  const monitors = createBrowserMonitorRunner({
    store,
    getProfile: () => store.getState('profile', {}),
    bridge,
    config,
  })

  ctx.reflect.provide('jobHubCollector', {
    ...base,
    ...monitors,
    platformCatalog: catalogMeta(),
  })
}
