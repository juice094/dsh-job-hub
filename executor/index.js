// Cordis row: dsh-job-hub/executor — semi-automatic executor + user-only browser assist helpers.

import { join } from 'node:path'
import { homedir } from 'node:os'
import z from '@deepseek-ai/schemastery'
import { createExecutor } from './runner.js'
import { createWebBridgeClient } from './bridge.js'
import { createBrowserAssist } from './assist.js'

export const name = 'job-hub-executor'
export const inject = ['jobHubStore']
export const Config = z.object({
  dryRun: z.boolean().default(true),
  transport: z.string().default('cua'),
  webBridgeUrl: z.string().default('http://127.0.0.1:10086'),
  minIntervalMs: z.number().default(45000),
  jitterMs: z.number().default(30000),
  dailyLimit: z.number().default(10),
  failureThreshold: z.number().default(3),
  screenshotDir: z.string().default(''),
  platformSelectors: z.dict(z.any()).default({}),
})

export function apply(ctx, config = {}) {
  const executor = createExecutor({ store: ctx.jobHubStore, config })
  const bridge = createWebBridgeClient({ baseUrl: config.webBridgeUrl || 'http://127.0.0.1:10086' })
  const screenshotDir = config.screenshotDir?.trim() || join(homedir(), '.dsh', 'storages', 'job-hub', 'screenshots')
  const assist = createBrowserAssist({
    bridge,
    store: ctx.jobHubStore,
    screenshotDir,
    isDryRun: () => executor.getStatus().dryRun,
  })

  ctx.reflect.provide('jobHubExecutor', {
    ...executor,
    ...assist,
    selectorsForPlatform: (platform) => executor.getStatus().platformSelectors?.[platform] || {},
  })
}
