// Cordis row: dsh-job-hub/store — provides ctx service jobHubStore.

import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { createJobStore } from './db.js'

export const name = 'job-hub-store'
export const Config = z.object({
  dbPath: z.string().default(''),
})

export function apply(ctx, config = {}) {
  const dbPath = config.dbPath?.trim()
    || process.env.DSH_JOB_HUB_DB
    || join(homedir(), '.dsh', 'storages', 'job-hub', 'jobs.db')
  const store = createJobStore({ dbPath })
  ctx.effect(() => () => store.close(), 'job-hub-store: close sqlite')
  ctx.reflect.provide('jobHubStore', store)
}
