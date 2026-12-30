// Pure node:sqlite store for dsh-job-hub (no Cordis imports; directly unit-testable).

import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { redactValue, sanitizeHttpUrl, canonicalUrl } from '../lib/redact.js'
import { scoreJob } from '../lib/match.js'
import { parseSalaryDetail, extractTech, parsePublishTs } from '../lib/text-parse.js'
import { experienceRuleMatches } from '../lib/experience-rule.js'
import { TRACK_STATUSES } from '../lib/rank.js'
import { maskPhoneNumbers, parseInboxTime } from '../lib/cua-inbox.js'

const OPEN_TASK_STATUSES = `('pending', 'approved', 'running')`
const VALID_JOB_STATUSES = new Set(['new', 'queued', 'approved', 'executing', 'simulated', 'done', 'failed', 'rejected', 'archived'])
const VALID_TRACK = new Set(TRACK_STATUSES.map(t => t.value))
const VALID_INTERACTION_STATUS = new Set(['draft', 'pending', 'prepared', 'simulated', 'done', 'failed'])
const INTERACTION_COLS = 'id, job_id, kind, direction, content, file_name, status, result_json, create_time, update_time'
const INBOX_PLATFORMS = ['boss', 'job51', 'zhilian', 'liepin']
const PLATFORM_DOMAINS = { boss: 'zhipin.com', job51: '51job.com', zhilian: 'zhaopin.com', liepin: 'liepin.com' }
const VALID_ACCOUNT_STATUS = new Set(['unknown', 'online', 'logged_out', 'risk', 'disabled'])
const VALID_MSG_DIRECTION = new Set(['in', 'out', 'system', 'unknown'])

function normalizeInboxPlatform(p) {
  const s = String(p || '').trim().toLowerCase()
  if (s === '51job') return 'job51'
  return INBOX_PLATFORMS.includes(s) ? s : ''
}

function cleanMultiline(value, max = 2000) {
  return maskPhoneNumbers(String(value ?? '').replace(/\r\n?/g, '\n').trim()).slice(0, max)
}

function safeHttpUrlOrEmpty(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  try { return sanitizeHttpUrl(s) } catch { return '' }
}

function jobPlatformMatchesInbox(jobPlatform, inboxPlatform) {
  const jp = String(jobPlatform || '').toLowerCase()
  if (inboxPlatform === 'job51') return jp === '51job' || jp === 'job51'
  return jp === inboxPlatform
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

function cleanText(value, max = 200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function safeParse(json, fallback) {
  try { return JSON.parse(json) } catch { return fallback }
}

function nullableNum(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function jobDedupId(item) {
  const platform = cleanText(item.platform || 'manual', 40).toLowerCase() || 'manual'
  const externalId = cleanText(item.externalId, 160)
  if (externalId) return `${platform}:${externalId}`
  if (item.url) return `url:${sha256(canonicalUrl(item.url)).slice(0, 32)}`
  return `hash:${sha256(`${platform}|${cleanText(item.company, 120).toLowerCase()}|${cleanText(item.title).toLowerCase()}|${cleanText(item.city, 60).toLowerCase()}`).slice(0, 32)}`
}

// Query-layer filters (do not mutate stored rows): campus-only experience guard and required-degree whitelist.
function fallbackWorkYearTag(tags) {
  return tags.find(t => /无需经验|经验不限|在校|应届/.test(t)) || tags.find(t => /年|经验/.test(t)) || (tags.includes('实习') ? '实习' : '')
}

function fallbackDegreeTag(tags) {
  const hit = tags.find(t => /^(统招)?(本科|大专|硕士|博士)$|^学历不限$/.test(t)) || ''
  return hit.replace(/^统招/, '')
}

export function jobMatchesListFilters(job, { campusOnly = false, experienceRule = '', degrees = [], maxPublishDays = 0, activeHrOnly = false, nowMs = Date.now() } = {}) {
  const tags = Array.isArray(job.tags) ? job.tags.map(String) : []
  const effRule = experienceRule || (campusOnly ? 'le_1y' : '')
  if (effRule && !experienceRuleMatches(job, effRule)) return false
  if (Array.isArray(degrees) && degrees.length) {
    const degTag = job.degree || tags.find(t => /^(本科|硕士|博士|大专|学历不限)$/.test(t.trim())) || ''
    if (degTag && !degrees.includes(degTag)) return false
  }
  if (Number(maxPublishDays) > 0 && job.publishTs > 0 && nowMs - job.publishTs > Number(maxPublishDays) * 86400000) return false
  if (activeHrOnly && !/活跃|在线|分钟前|小时前|今日回复|回复率高|1天内处理/.test(String(job.hrActive || ''))) return false
  return true
}

export function normalizeJobInput(raw = {}) {
  const title = cleanText(raw.title, 200)
  if (!title) throw new Error('job title is required')
  let url = ''
  if (raw.url) {
    try { url = sanitizeHttpUrl(raw.url) } catch { url = '' }
  }
  const tags = Array.isArray(raw.tags) ? raw.tags.map(t => cleanText(t, 40)).filter(Boolean).slice(0, 20) : []
  const sd = parseSalaryDetail(raw.salary || '', `${title}\n${String(raw.jdText ?? '').slice(0, 3000)}`)
  const payMin = raw.payMin !== undefined && raw.payMin !== null ? nullableNum(raw.payMin) : sd.payMin
  const payMax = raw.payMax !== undefined && raw.payMax !== null ? nullableNum(raw.payMax) : sd.payMax
  const monthsRaw = nullableNum(raw.months)
  const months = monthsRaw && monthsRaw >= 1 && monthsRaw <= 24 ? Math.round(monthsRaw) : sd.months
  const tech = Array.isArray(raw.tech) && raw.tech.length
    ? raw.tech.map(t => cleanText(t, 40)).filter(Boolean).slice(0, 30)
    : extractTech(`${title}\n${raw.jdText ?? ''}`)
  const deadlineRaw = String(raw.deadline ?? '').trim()
  const deadline = /^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw) ? deadlineRaw : ''
  const hc = raw.hc !== undefined ? nullableNum(raw.hc) : null
  const publishTime = cleanText(raw.publishTime, 25)
  const publishTs = Number(raw.publishTs) > 0 ? Math.trunc(Number(raw.publishTs)) : parsePublishTs(publishTime)
  const hrActive = cleanText(raw.hrActive, 50)
  const workYear = cleanText(raw.workYear || fallbackWorkYearTag(tags), 30)
  const degree = cleanText(raw.degree || fallbackDegreeTag(tags), 20).replace(/^统招/, '')
  const fields = {
    platform: cleanText(raw.platform || 'manual', 40).toLowerCase() || 'manual',
    externalId: cleanText(raw.externalId, 160),
    title,
    company: cleanText(raw.company, 120),
    city: cleanText(raw.city, 60),
    salary: cleanText(raw.salary, 60) || (payMin !== null ? `${payMin}-${payMax}K·${months}薪` : ''),
    url,
    jdText: String(raw.jdText ?? '').slice(0, 20000),
    tags,
    payMin: payMin !== null && payMin >= 0 ? payMin : null,
    payMax: payMax !== null && payMax >= 0 ? payMax : null,
    months,
    hc: hc !== null && hc >= 0 ? Math.round(hc) : null,
    deadline,
    district: cleanText(raw.district, 30),
    tech,
    publishTime,
    publishTs,
    hrActive,
    workYear,
    degree,
  }
  const contentHash = sha256(JSON.stringify([fields.title, fields.company, fields.city, fields.salary, fields.jdText, fields.deadline, fields.hc]))
  return { id: jobDedupId(fields), ...fields, contentHash }
}

function rowToJob(row) {
  if (!row) return null
  const tags = safeParse(row.tags_json, [])
  return {
    id: row.id,
    platform: row.platform,
    externalId: row.external_id,
    title: row.title,
    company: row.company,
    city: row.city,
    district: row.district || '',
    salary: row.salary,
    payMin: row.pay_min_k ?? null,
    payMax: row.pay_max_k ?? null,
    months: row.months || 12,
    hc: row.hc ?? null,
    deadline: row.deadline || '',
    publishTime: row.publish_time || '',
    publishTs: row.publish_ts || 0,
    hrActive: row.hr_active || '',
    workYear: row.work_year || fallbackWorkYearTag(tags),
    degree: row.degree || fallbackDegreeTag(tags),
    url: row.url,
    jdText: row.jd_text,
    tags,
    tech: safeParse(row.tech_json, []),
    contentHash: row.content_hash,
    score: row.score,
    scoreReasons: safeParse(row.score_reasons, []),
    favorite: Boolean(row.favorite),
    trackStatus: row.track_status || '',
    semanticScore: row.semantic_score ?? null,
    semanticTime: row.semantic_time || 0,
    note: row.note || '',
    status: row.status,
    firstSeenTime: row.first_seen_time,
    lastSeenTime: row.last_seen_time,
    createTime: row.create_time,
    updateTime: row.update_time,
  }
}

function rowToTask(row) {
  if (!row) return null
  return {
    id: row.id,
    jobId: row.job_id,
    action: row.action,
    greeting: row.greeting,
    mode: row.mode,
    status: row.status,
    decidedBy: row.decided_by,
    decidedTime: row.decided_time,
    result: safeParse(row.result_json, {}),
    createTime: row.create_time,
    updateTime: row.update_time,
    ...(row.job_title !== undefined ? { jobTitle: row.job_title, jobCompany: row.job_company, jobPlatform: row.job_platform, jobUrl: row.job_url } : {}),
  }
}

function rowToInteraction(r) {
  return {
    id: r.id, jobId: r.job_id, kind: r.kind, direction: r.direction,
    content: r.content, fileName: r.file_name, status: r.status,
    result: safeParse(r.result_json, {}), createTime: r.create_time, updateTime: r.update_time,
  }
}

function rowToAccount(r) {
  if (!r) return null
  return {
    id: r.id,
    platform: r.platform,
    label: r.label || '',
    accountName: r.account_name || '',
    phoneMasked: r.phone_masked || '',
    status: r.status || 'unknown',
    enabled: Boolean(r.enabled),
    browserAppId: r.browser_app_id || 'MSEdge',
    messageUrl: r.message_url || '',
    unreadCount: Number(r.unread_count || 0),
    lastCheckTime: Number(r.last_check_time || 0),
    lastSyncTime: Number(r.last_sync_time || 0),
    note: r.note || '',
    source: r.source || 'manual',
    isDefault: Boolean(r.is_default),
    createTime: r.create_time,
    updateTime: r.update_time,
  }
}

function rowToInboxThread(r) {
  if (!r) return null
  return {
    id: r.id,
    platform: r.platform,
    accountId: r.account_id || '',
    externalKey: r.external_key || '',
    contactName: r.contact_name || '',
    company: r.company || '',
    jobTitle: r.job_title || '',
    jobId: r.job_id || '',
    jobManual: Boolean(r.job_manual),
    jobUrl: r.job_url || '',
    lastMessage: r.last_message || '',
    lastMessageAt: r.last_message_at || '',
    lastMessageTs: Number(r.last_message_ts || 0),
    unreadCount: Number(r.unread_count || 0),
    archived: Boolean(r.archived),
    source: r.source || 'cua',
    firstSeenTime: r.first_seen_time,
    lastSyncTime: r.last_sync_time,
    createTime: r.create_time,
    updateTime: r.update_time,
    ...(r.linked_job_title !== undefined ? { linkedJobTitle: r.linked_job_title || '', linkedCompany: r.linked_company || '' } : {}),
  }
}

function rowToInboxMessage(r) {
  if (!r) return null
  return { id: r.id, threadId: r.thread_id, direction: r.direction, content: r.content, msgTime: r.msg_time || '', source: r.source || 'cua', createTime: r.create_time }
}

export function createJobStore({ dbPath = ':memory:', now = () => Date.now() } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      external_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      salary TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      jd_text TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      content_hash TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      score_reasons TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'new',
      first_seen_time INTEGER NOT NULL,
      last_seen_time INTEGER NOT NULL,
      create_time INTEGER NOT NULL,
      update_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_status_score ON jobs(status, score DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(url);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      action TEXT NOT NULL DEFAULT 'greet',
      greeting TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'dry_run',
      status TEXT NOT NULL DEFAULT 'pending',
      decided_by TEXT NOT NULL DEFAULT '',
      decided_time INTEGER NOT NULL DEFAULT 0,
      result_json TEXT NOT NULL DEFAULT '{}',
      create_time INTEGER NOT NULL,
      update_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, create_time DESC);
    CREATE INDEX IF NOT EXISTS idx_tasks_job ON tasks(job_id);
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event TEXT NOT NULL,
      actor TEXT NOT NULL,
      job_id TEXT NOT NULL DEFAULT '',
      task_id TEXT NOT NULL DEFAULT '',
      detail_json TEXT NOT NULL DEFAULT '{}',
      create_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(create_time DESC);
    CREATE TABLE IF NOT EXISTS kv_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      update_time INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS interactions (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'message',
      direction TEXT NOT NULL DEFAULT 'out',
      content TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'done',
      result_json TEXT NOT NULL DEFAULT '{}',
      create_time INTEGER NOT NULL,
      update_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_interactions_job ON interactions(job_id, create_time DESC);
    CREATE TABLE IF NOT EXISTS platform_accounts (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      account_name TEXT NOT NULL DEFAULT '',
      phone_masked TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'unknown',
      enabled INTEGER NOT NULL DEFAULT 1,
      browser_app_id TEXT NOT NULL DEFAULT 'MSEdge',
      message_url TEXT NOT NULL DEFAULT '',
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_check_time INTEGER NOT NULL DEFAULT 0,
      last_sync_time INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      is_default INTEGER NOT NULL DEFAULT 0,
      create_time INTEGER NOT NULL,
      update_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_accounts_platform ON platform_accounts(platform);
    CREATE TABLE IF NOT EXISTS inbox_threads (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      account_id TEXT NOT NULL DEFAULT '',
      external_key TEXT NOT NULL DEFAULT '',
      contact_name TEXT NOT NULL DEFAULT '',
      company TEXT NOT NULL DEFAULT '',
      job_title TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      job_manual INTEGER NOT NULL DEFAULT 0,
      job_url TEXT NOT NULL DEFAULT '',
      last_message TEXT NOT NULL DEFAULT '',
      last_message_at TEXT NOT NULL DEFAULT '',
      last_message_ts INTEGER NOT NULL DEFAULT 0,
      unread_count INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'cua',
      first_seen_time INTEGER NOT NULL,
      last_sync_time INTEGER NOT NULL,
      create_time INTEGER NOT NULL,
      update_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_inbox_threads_platform ON inbox_threads(platform, last_message_ts DESC);
    CREATE INDEX IF NOT EXISTS idx_inbox_threads_job ON inbox_threads(job_id, last_message_ts DESC);
    CREATE TABLE IF NOT EXISTS inbox_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'unknown',
      content TEXT NOT NULL DEFAULT '',
      msg_time TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'cua',
      create_time INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_inbox_messages_thread ON inbox_messages(thread_id, create_time);
  `)

  // Seed four built-in platform account slots (id == platform key); users may also add secondary accounts.
  const defaultAccountSeeds = [
    ['boss', 'Boss直聘主账号', 'https://www.zhipin.com/web/geek/chat'],
    ['job51', '前程无忧主账号', 'https://we.51job.com/pc/search'],
    ['zhilian', '智联招聘主账号', 'https://www.zhaopin.com/'],
    ['liepin', '猎聘主账号', 'https://www.liepin.com/'],
  ]
  const tsSeed = now()
  for (const [p, label, msgUrl] of defaultAccountSeeds) {
    const found = db.prepare('SELECT id FROM platform_accounts WHERE platform = ? AND is_default = 1 LIMIT 1').get(p)
    if (!found) {
      db.prepare(`INSERT OR IGNORE INTO platform_accounts (id, platform, label, message_url, is_default, create_time, update_time)
        VALUES (?, ?, ?, ?, 1, ?, ?)`).run(p, p, label, msgUrl, tsSeed, tsSeed)
    }
  }

  // Additive, idempotent migrations for richer comparison/resume fields.
  const jobCols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map(r => r.name))
  const extraCols = [
    ['favorite', 'INTEGER NOT NULL DEFAULT 0'],
    ['track_status', `TEXT NOT NULL DEFAULT ''`],
    ['pay_min_k', 'REAL'],
    ['pay_max_k', 'REAL'],
    ['months', 'INTEGER NOT NULL DEFAULT 12'],
    ['hc', 'INTEGER'],
    ['deadline', `TEXT NOT NULL DEFAULT ''`],
    ['district', `TEXT NOT NULL DEFAULT ''`],
    ['tech_json', `TEXT NOT NULL DEFAULT '[]'`],
    ['semantic_score', 'REAL'],
    ['semantic_time', 'INTEGER NOT NULL DEFAULT 0'],
    ['note', `TEXT NOT NULL DEFAULT ''`],
    ['publish_time', `TEXT NOT NULL DEFAULT ''`],
    ['publish_ts', 'INTEGER NOT NULL DEFAULT 0'],
    ['hr_active', `TEXT NOT NULL DEFAULT ''`],
    ['work_year', `TEXT NOT NULL DEFAULT ''`],
    ['degree', `TEXT NOT NULL DEFAULT ''`],
  ]
  for (const [col, def] of extraCols) {
    if (!jobCols.has(col)) db.exec(`ALTER TABLE jobs ADD COLUMN ${col} ${def}`)
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_publish_ts ON jobs(publish_ts DESC)')

  // One-time correction for rows previously imported with annual "20-40万/年" misread as monthly 200-400k.
  try {
    if (!getState('salary_annual_fix_v1', false)) {
      const annualRows = db.prepare("SELECT id, salary FROM jobs WHERE salary LIKE '%万/年%' OR salary LIKE '%万/ 年%' OR salary LIKE '%年薪%'").all()
      const stmtFix = db.prepare('UPDATE jobs SET pay_min_k = ?, pay_max_k = ? WHERE id = ?')
      let fixed = 0
      for (const r of annualRows) {
        const sd = parseSalaryDetail(r.salary, '')
        if (sd.payMin !== null) { stmtFix.run(sd.payMin, sd.payMax, r.id); fixed += 1 }
      }
      setState('salary_annual_fix_v1', { fixedAt: now(), fixed })
      if (fixed > 0) appendAudit({ event: 'salary_annual_units_fixed', actor: 'system', detail: { fixed } })
    }
  } catch { /* non-fatal migration guard */ }

  const stmtGetJob = db.prepare('SELECT * FROM jobs WHERE id = ?')
  const stmtGetJobByUrl = db.prepare('SELECT * FROM jobs WHERE url = ? LIMIT 1')
  const stmtListJobs = db.prepare('SELECT * FROM jobs WHERE status = COALESCE(?, status) ORDER BY score DESC, last_seen_time DESC LIMIT ? OFFSET ?')
  const stmtInsertJob = db.prepare(`INSERT INTO jobs (id, platform, external_id, title, company, city, salary, url, jd_text, tags_json,
    content_hash, score, score_reasons, status, first_seen_time, last_seen_time, create_time, update_time,
    pay_min_k, pay_max_k, months, hc, deadline, district, tech_json, publish_time, publish_ts, hr_active, work_year, degree)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const stmtUpdateJob = db.prepare(`UPDATE jobs SET title=?, company=?, city=?, salary=?, url=?, jd_text=?, tags_json=?, content_hash=?,
    score=?, score_reasons=?, last_seen_time=?, update_time=?, pay_min_k=?, pay_max_k=?, months=?, hc=?, deadline=?, district=?, tech_json=?,
    publish_time=?, publish_ts=?, hr_active=?, work_year=?, degree=? WHERE id=?`)
  const stmtTouchJob = db.prepare(`UPDATE jobs SET last_seen_time = ?,
    url = CASE WHEN ? != '' THEN ? ELSE url END,
    publish_time = CASE WHEN ? != '' THEN ? ELSE publish_time END,
    publish_ts = CASE WHEN ? > 0 THEN ? ELSE publish_ts END,
    hr_active = CASE WHEN ? != '' THEN ? ELSE hr_active END,
    work_year = CASE WHEN ? != '' THEN ? ELSE work_year END,
    degree = CASE WHEN ? != '' THEN ? ELSE degree END WHERE id = ?`)
  const stmtGetTask = db.prepare('SELECT * FROM tasks WHERE id = ?')
  const stmtOpenTaskByJob = db.prepare(`SELECT * FROM tasks WHERE job_id = ? AND status IN ${OPEN_TASK_STATUSES} LIMIT 1`)
  const stmtTaskCols = `SELECT t.id, t.job_id, t.action, t.greeting, t.mode, t.status, t.decided_by, t.decided_time, t.result_json,
    t.create_time, t.update_time, j.title AS job_title, j.company AS job_company, j.platform AS job_platform, j.url AS job_url
    FROM tasks t LEFT JOIN jobs j ON j.id = t.job_id`

  const stale = db.prepare(`UPDATE tasks SET status = 'approved', update_time = ? WHERE status = 'running'`).run(now()).changes
  if (stale > 0) {
    db.prepare(`UPDATE jobs SET status = 'approved', update_time = ? WHERE status = 'executing'`).run(now())
    db.prepare(`INSERT INTO audit_log (event, actor, detail_json, create_time) VALUES (?, ?, ?, ?)`)
      .run('stale_tasks_recovered', 'system', JSON.stringify({ count: Number(stale) }), now())
  }

  function appendAudit({ event, actor = 'system', jobId = '', taskId = '', detail = {} }) {
    const payload = JSON.stringify(redactValue(detail ?? {})).slice(0, 8000)
    db.prepare('INSERT INTO audit_log (event, actor, job_id, task_id, detail_json, create_time) VALUES (?, ?, ?, ?, ?, ?)')
      .run(cleanText(event, 60), cleanText(actor, 30), String(jobId ?? ''), String(taskId ?? ''), payload, now())
  }

  function getJob(id) {
    return rowToJob(stmtGetJob.get(String(id)))
  }

  function getTask(id) {
    return rowToTask(stmtGetTask.get(String(id)))
  }

  function setJobStatus(jobId, status) {
    if (!VALID_JOB_STATUSES.has(status)) throw new Error(`invalid job status: ${status}`)
    db.prepare('UPDATE jobs SET status = ?, update_time = ? WHERE id = ?').run(status, now(), jobId)
  }

  function upsertJobs(items, { profile = {}, source = '' } = {}) {
    if (!Array.isArray(items)) throw new Error('items must be an array')
    const batch = items.slice(0, 500)
    let inserted = 0
    let updated = 0
    let duplicates = 0
    let invalid = 0
    const ids = []
    const ts = now()
    db.exec('BEGIN')
    try {
      for (const raw of batch) {
        let norm
        try { norm = normalizeJobInput(raw) } catch { invalid += 1; continue }
        let existing = stmtGetJob.get(norm.id)
        // Cross-source URL dedup: different platform tags or RSS feeds pointing at the exact same canonical URL must not create duplicates.
        if (!existing && norm.url) {
          existing = stmtGetJobByUrl.get(norm.url) || null
        }
        const rowId = existing ? existing.id : norm.id
        const judged = scoreJob(norm, profile)
        if (!existing) {
          stmtInsertJob.run(norm.id, norm.platform, norm.externalId, norm.title, norm.company, norm.city, norm.salary, norm.url, norm.jdText,
            JSON.stringify(norm.tags), norm.contentHash, judged.score, JSON.stringify(judged.reasons),
            judged.excluded ? 'archived' : 'new', ts, ts, ts, ts,
            norm.payMin, norm.payMax, norm.months, norm.hc, norm.deadline, norm.district, JSON.stringify(norm.tech),
            norm.publishTime, norm.publishTs, norm.hrActive, norm.workYear, norm.degree)
          inserted += 1
        } else if (existing.content_hash !== norm.contentHash) {
          stmtUpdateJob.run(norm.title, norm.company, norm.city, norm.salary, norm.url, norm.jdText, JSON.stringify(norm.tags),
            norm.contentHash, judged.score, JSON.stringify(judged.reasons), ts, ts,
            norm.payMin, norm.payMax, norm.months, norm.hc, norm.deadline, norm.district, JSON.stringify(norm.tech),
            norm.publishTime, norm.publishTs, norm.hrActive, norm.workYear, norm.degree, rowId)
          updated += 1
        } else {
          stmtTouchJob.run(ts, norm.url, norm.url,
            norm.publishTime, norm.publishTime, norm.publishTs, norm.publishTs, norm.hrActive, norm.hrActive,
            norm.workYear, norm.workYear, norm.degree, norm.degree, rowId)
          duplicates += 1
        }
        ids.push(rowId)
      }
      const dupTotal = Number(getState('stat_duplicates_total', 0)) + duplicates
      setState('stat_duplicates_total', dupTotal)
      appendAudit({ event: 'jobs_upserted', actor: 'system', detail: { source, inserted, updated, duplicates, invalid } })
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return { inserted, updated, duplicates, invalid, ids }
  }

  function listJobs({ status = '', limit = 200, offset = 0, cities = [], campusOnly = false, experienceRule = '', degrees = [], maxPublishDays = 0, activeHrOnly = false, nowMs = Date.now() } = {}) {
    const cap = Math.min(1000, Math.max(1, Math.trunc(Number(limit) || 200)))
    const off = Math.max(0, Math.trunc(Number(offset) || 0))
    const cleanCities = (Array.isArray(cities) ? cities : []).map(c => String(c ?? '').trim()).filter(Boolean).slice(0, 20)
    const cleanDegrees = (Array.isArray(degrees) ? degrees : []).map(d => String(d ?? '').trim()).filter(Boolean).slice(0, 10)
    const maxPubDays = Math.max(0, Number(maxPublishDays) || 0)
    const hasPost = Boolean(campusOnly || experienceRule || cleanDegrees.length || maxPubDays > 0 || activeHrOnly)
    const fetchLimit = hasPost ? Math.min(1000, (off + cap) * 5) : cap
    const fetchOffset = hasPost ? 0 : off
    let rows
    if (cleanCities.length) {
      const whereCity = cleanCities.map(() => 'city LIKE ?').join(' OR ')
      rows = db.prepare(`SELECT * FROM jobs WHERE status = COALESCE(?, status) AND (${whereCity}) ORDER BY score DESC, last_seen_time DESC LIMIT ? OFFSET ?`)
        .all(status || null, ...cleanCities.map(c => `%${c}%`), fetchLimit, fetchOffset)
    } else {
      rows = stmtListJobs.all(status || null, fetchLimit, fetchOffset)
    }
    const list = rows.map(rowToJob).filter(j => jobMatchesListFilters(j, { campusOnly, experienceRule, degrees: cleanDegrees, maxPublishDays: maxPubDays, activeHrOnly, nowMs }))
    return hasPost ? list.slice(off, off + cap) : list
  }

  // On-demand detail enrichment: updates full JD + structured experience/degree and recomputes tech/score.
  function updateJobDetail(jobId, patch = {}, { profile = {}, actor = 'user' } = {}) {
    const existingRow = stmtGetJob.get(String(jobId))
    if (!existingRow) throw new Error('job not found')
    const ex = rowToJob(existingRow)
    const newJd = String(patch.jdText || '').trim()
    const jdText = newJd.length >= 120 ? newJd.slice(0, 20000) : ex.jdText
    const workYear = cleanText(patch.workYear, 30) || ex.workYear || ''
    const degree = cleanText(patch.degree, 20).replace(/^统招/, '') || ex.degree || ''
    const norm = normalizeJobInput({
      ...ex,
      jdText,
      workYear,
      degree,
      tags: [...new Set([...(degree ? [degree] : []), ...(workYear ? [workYear] : []), ...(Array.isArray(ex.tags) ? ex.tags.filter(t => t !== degree && t !== workYear) : [])])].slice(0, 20),
    })
    const judged = scoreJob(norm, profile)
    db.prepare(`UPDATE jobs SET jd_text=?, content_hash=?, score=?, score_reasons=?, tech_json=?, tags_json=?, work_year=?, degree=?, update_time=? WHERE id=?`)
      .run(norm.jdText, norm.contentHash, judged.score, JSON.stringify(judged.reasons), JSON.stringify(norm.tech), JSON.stringify(norm.tags), norm.workYear, norm.degree, now(), String(jobId))
    appendAudit({ event: 'job_detail_enriched', actor, jobId: String(jobId), detail: { jdLen: norm.jdText.length, workYear: norm.workYear, degree: norm.degree } })
    return getJob(jobId)
  }

  function rescoreNew(profile) {
    const rows = db.prepare(`SELECT * FROM jobs WHERE status IN ('new', 'queued')`).all()
    const ts = now()
    const stmt = db.prepare('UPDATE jobs SET score = ?, score_reasons = ?, update_time = ? WHERE id = ?')
    db.exec('BEGIN')
    try {
      for (const row of rows) {
        const job = rowToJob(row)
        const judged = scoreJob(job, profile)
        stmt.run(judged.score, JSON.stringify(judged.reasons), ts, job.id)
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return rows.length
  }

  function setFavorite(jobId, favorite, actor = 'user') {
    const ts = now()
    const res = db.prepare('UPDATE jobs SET favorite = ?, update_time = ? WHERE id = ?').run(favorite ? 1 : 0, ts, String(jobId))
    if (res.changes !== 1) throw new Error('job not found')
    appendAudit({ event: 'job_favorite', actor, jobId: String(jobId), detail: { favorite: Boolean(favorite) } })
    return getJob(jobId)
  }

  function setTrackStatus(jobId, trackStatus, actor = 'user') {
    const val = String(trackStatus ?? '')
    if (!VALID_TRACK.has(val)) throw new Error(`invalid trackStatus: ${val}`)
    const res = db.prepare('UPDATE jobs SET track_status = ?, update_time = ? WHERE id = ?').run(val, now(), String(jobId))
    if (res.changes !== 1) throw new Error('job not found')
    appendAudit({ event: 'job_track_changed', actor, jobId: String(jobId), detail: { trackStatus: val || 'none' } })
    return getJob(jobId)
  }

  function setNote(jobId, note, actor = 'user') {
    const text = String(note ?? '').trim().slice(0, 2000)
    const res = db.prepare('UPDATE jobs SET note = ?, update_time = ? WHERE id = ?').run(text, now(), String(jobId))
    if (res.changes !== 1) throw new Error('job not found')
    appendAudit({ event: 'job_note_updated', actor, jobId: String(jobId), detail: { length: text.length } })
    return getJob(jobId)
  }

  function setSemanticScores(scoreMap, meta = {}) {
    const ts = now()
    const entries = Object.entries(scoreMap || {}).slice(0, 1000)
    let updated = 0
    const stmt = db.prepare('UPDATE jobs SET semantic_score = ?, semantic_time = ? WHERE id = ?')
    db.exec('BEGIN')
    try {
      for (const [id, val] of entries) {
        const n = Number(val)
        if (!Number.isFinite(n)) continue
        updated += Number(stmt.run(Math.round(Math.min(100, Math.max(0, n)) * 10) / 10, ts, String(id)).changes)
      }
      setState('semantic_info', { model: meta.model || '', scoredAt: ts, count: updated })
      appendAudit({ event: 'semantic_scored', actor: 'system', detail: { count: updated, model: meta.model || '' } })
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return { updated }
  }

  function addInteraction({ jobId, kind = 'message', direction = 'out', content = '', fileName = '', status = 'done', result = {} }, actor = 'user') {
    const job = getJob(jobId)
    if (!job) throw new Error('job not found')
    const id = randomUUID()
    const ts = now()
    const safeStatus = VALID_INTERACTION_STATUS.has(status) ? status : 'done'
    db.prepare(`INSERT INTO interactions (id, job_id, kind, direction, content, file_name, status, result_json, create_time, update_time)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, job.id, cleanText(kind, 30) || 'message', cleanText(direction, 10) || 'out', String(content ?? '').slice(0, 4000),
        cleanText(fileName, 200), safeStatus, JSON.stringify(redactValue(result || {})), ts, ts)
    appendAudit({ event: 'interaction_recorded', actor, jobId: job.id, detail: { kind, direction, status: safeStatus, fileName: cleanText(fileName, 80) } })
    return rowToInteraction(db.prepare(`SELECT ${INTERACTION_COLS} FROM interactions WHERE id = ?`).get(id))
  }

  function listInteractions({ jobId = '', limit = 100 } = {}) {
    const cap = Math.min(300, Math.max(1, Math.trunc(Number(limit) || 100)))
    const rows = jobId
      ? db.prepare(`SELECT ${INTERACTION_COLS} FROM interactions WHERE job_id = ? ORDER BY create_time DESC LIMIT ?`).all(String(jobId), cap)
      : db.prepare(`SELECT ${INTERACTION_COLS} FROM interactions ORDER BY create_time DESC LIMIT ?`).all(cap)
    return rows.map(rowToInteraction)
  }

  function markInteractionStatus(id, status) {
    if (!VALID_INTERACTION_STATUS.has(status)) throw new Error(`invalid interaction status: ${status}`)
    const res = db.prepare('UPDATE interactions SET status = ?, update_time = ? WHERE id = ?').run(status, now(), String(id))
    if (res.changes !== 1) throw new Error('interaction not found')
    return rowToInteraction(db.prepare(`SELECT ${INTERACTION_COLS} FROM interactions WHERE id = ?`).get(String(id)))
  }

  function createTask({ jobId, greeting, mode = 'dry_run', action = 'greet', actor = 'user' }) {
    const job = getJob(jobId)
    if (!job) throw new Error('job not found')
    const cleanGreeting = String(greeting ?? '').trim().slice(0, 1000)
    if (!cleanGreeting) throw new Error('greeting must not be empty')
    const open = stmtOpenTaskByJob.get(job.id)
    if (open) return { task: rowToTask(open), created: false }
    const ts = now()
    const id = randomUUID()
    const safeMode = mode === 'live' ? 'live' : 'dry_run'
    db.exec('BEGIN')
    try {
      db.prepare(`INSERT INTO tasks (id, job_id, action, greeting, mode, status, create_time, update_time)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`)
        .run(id, job.id, action === 'apply' ? 'apply' : 'greet', cleanGreeting, safeMode, ts, ts)
      if (job.status !== 'queued') setJobStatus(job.id, 'queued')
      appendAudit({ event: 'task_created', actor, jobId: job.id, taskId: id, detail: { mode: safeMode, action } })
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return { task: getTask(id), created: true }
  }

  function decideTask(taskId, decision, { actor = 'user', greeting } = {}) {
    if (actor !== 'user') throw new Error('only user can approve or reject tasks')
    const task = getTask(taskId)
    if (!task) throw new Error('task not found')
    const next = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : null
    if (!next) throw new Error('decision must be approve or reject')
    const allowedFrom = next === 'approved' ? ['pending'] : ['pending', 'approved']
    if (!allowedFrom.includes(task.status)) throw new Error(`cannot ${decision} task in status ${task.status}`)
    const ts = now()
    const nextGreeting = greeting !== undefined && String(greeting).trim()
      ? String(greeting).trim().slice(0, 1000)
      : task.greeting
    db.prepare('UPDATE tasks SET status = ?, greeting = ?, decided_by = ?, decided_time = ?, update_time = ? WHERE id = ?')
      .run(next, nextGreeting, 'user', ts, ts, task.id)
    setJobStatus(task.jobId, next === 'approved' ? 'approved' : 'rejected')
    appendAudit({ event: next === 'approved' ? 'task_approved' : 'task_rejected', actor: 'user', jobId: task.jobId, taskId: task.id })
    return getTask(task.id)
  }

  function markTaskRunning(taskId) {
    const ts = now()
    const res = db.prepare(`UPDATE tasks SET status = 'running', update_time = ? WHERE id = ? AND status = 'approved' AND decided_by = 'user'`)
      .run(ts, String(taskId))
    if (res.changes !== 1) return false
    const task = getTask(taskId)
    setJobStatus(task.jobId, 'executing')
    return true
  }

  function finishTask(taskId, { ok, stopped = false, mode = 'live', result = {} } = {}) {
    const status = stopped ? 'stopped' : ok ? 'succeeded' : 'failed'
    const ts = now()
    const task = getTask(taskId)
    if (!task) throw new Error('task not found')
    db.prepare('UPDATE tasks SET status = ?, mode = ?, result_json = ?, update_time = ? WHERE id = ?')
      .run(status, mode === 'live' ? 'live' : 'dry_run', JSON.stringify(redactValue(result)), ts, taskId)
    const jobStatus = stopped ? 'approved' : ok ? (mode === 'dry_run' ? 'simulated' : 'done') : 'failed'
    setJobStatus(task.jobId, jobStatus)
    appendAudit({
      event: stopped ? 'task_stopped' : ok ? 'task_executed' : 'task_failed',
      actor: 'executor', jobId: task.jobId, taskId,
      detail: { mode, status, result: redactValue(result) },
    })
    return getTask(taskId)
  }

  function cancelPendingTasks() {
    const ts = now()
    const res = db.prepare(`UPDATE tasks SET status = 'cancelled', update_time = ? WHERE status IN ('pending', 'approved')`).run(ts)
    db.prepare(`UPDATE jobs SET status = 'new', update_time = ? WHERE status IN ('queued', 'approved')`).run(ts)
    appendAudit({ event: 'pending_tasks_cancelled', actor: 'user', detail: { count: Number(res.changes) } })
    return Number(res.changes)
  }

  function listTasks({ status = '', limit = 100 } = {}) {
    const cap = Math.min(300, Math.max(1, Math.trunc(Number(limit) || 100)))
    return db.prepare(`${stmtTaskCols} WHERE t.status = COALESCE(?, t.status) ORDER BY t.create_time DESC LIMIT ?`)
      .all(status || null, cap).map(rowToTask)
  }

  function countLiveSucceededSince(sinceMs) {
    const row = db.prepare(`SELECT COUNT(*) AS c FROM tasks WHERE mode = 'live' AND status = 'succeeded' AND update_time >= ?`)
      .get(Number(sinceMs) || 0)
    return Number(row?.c ?? 0)
  }

  function listAudit({ limit = 100 } = {}) {
    const cap = Math.min(500, Math.max(1, Math.trunc(Number(limit) || 100)))
    return db.prepare('SELECT id, event, actor, job_id, task_id, detail_json, create_time FROM audit_log ORDER BY id DESC LIMIT ?')
      .all(cap).map(r => ({
        id: r.id, event: r.event, actor: r.actor, jobId: r.job_id, taskId: r.task_id,
        detail: safeParse(r.detail_json, {}), createTime: r.create_time,
      }))
  }

  function getState(key, fallback = null) {
    const row = db.prepare('SELECT value_json FROM kv_state WHERE key = ?').get(String(key))
    return row ? safeParse(row.value_json, fallback) : fallback
  }

  const stmtGetAccount = db.prepare('SELECT * FROM platform_accounts WHERE id = ?')
  const stmtGetInboxThread = db.prepare('SELECT * FROM inbox_threads WHERE id = ?')

  function writeAccountInternal(input = {}, writeAudit = true, actor = 'user') {
    const platform = normalizeInboxPlatform(input.platform)
    if (!platform) throw new Error('不支持的平台（仅支持 boss / job51 / zhilian / liepin）')
    const existing = input.id ? stmtGetAccount.get(String(input.id)) : null
    if (existing && existing.platform !== platform) throw new Error('不能修改已有账号所属平台')
    const id = existing ? existing.id : (input.id ? cleanText(input.id, 80) : `${platform}:${randomUUID().slice(0, 8)}`)
    let messageUrl = input.messageUrl !== undefined ? String(input.messageUrl || '').trim() : (existing?.message_url || '')
    if (messageUrl) {
      const u = new URL(sanitizeHttpUrl(messageUrl))
      const dom = PLATFORM_DOMAINS[platform]
      const host = u.hostname.toLowerCase()
      if (host !== dom && !host.endsWith('.' + dom)) throw new Error(`消息页 URL 域名必须属于官方域名 ${dom}`)
      messageUrl = u.toString()
    }
    const ts = now()
    const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : (existing ? existing.enabled : 1)
    const statusRaw = input.status !== undefined ? String(input.status) : (existing?.status || 'unknown')
    const status = VALID_ACCOUNT_STATUS.has(statusRaw) ? statusRaw : 'unknown'
    const unreadRaw = input.unreadCount !== undefined ? Number(input.unreadCount) : Number(existing?.unread_count || 0)
    const unreadCount = Number.isFinite(unreadRaw) ? Math.min(9999, Math.max(0, Math.round(unreadRaw))) : 0
    const accountName = input.accountName !== undefined ? cleanText(input.accountName, 60) : (existing?.account_name || '')
    const label = input.label !== undefined ? (cleanText(input.label, 60) || `${platform} 账号`) : (existing?.label || `${platform} 账号`)
    const phoneMasked = input.phoneMasked !== undefined ? cleanText(maskPhoneNumbers(input.phoneMasked), 30) : (existing?.phone_masked || '')
    const browserAppId = input.browserAppId !== undefined ? (cleanText(input.browserAppId, 60) || 'MSEdge') : (existing?.browser_app_id || 'MSEdge')
    const note = input.note !== undefined ? cleanMultiline(input.note, 500) : (existing?.note || '')
    const lastCheckTime = input.lastCheckTime !== undefined ? Number(input.lastCheckTime) || 0 : (existing?.last_check_time || 0)
    const lastSyncTime = input.lastSyncTime !== undefined ? Number(input.lastSyncTime) || 0 : (existing?.last_sync_time || 0)
    const source = cleanText(input.source || existing?.source || 'manual', 30) || 'manual'
    const isDefault = existing ? existing.is_default : (input.isDefault ? 1 : 0)
    const createTime = existing ? existing.create_time : ts
    db.prepare(`INSERT INTO platform_accounts (id, platform, label, account_name, phone_masked, status, enabled, browser_app_id,
      message_url, unread_count, last_check_time, last_sync_time, note, source, is_default, create_time, update_time)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET label=excluded.label, account_name=excluded.account_name, phone_masked=excluded.phone_masked,
        status=excluded.status, enabled=excluded.enabled, browser_app_id=excluded.browser_app_id, message_url=excluded.message_url,
        unread_count=excluded.unread_count, last_check_time=excluded.last_check_time, last_sync_time=excluded.last_sync_time,
        note=excluded.note, source=excluded.source, update_time=excluded.update_time`)
      .run(id, platform, label, accountName, phoneMasked, status, enabled, browserAppId, messageUrl, unreadCount, lastCheckTime, lastSyncTime, note, source, isDefault, createTime, ts)
    if (writeAudit) appendAudit({ event: 'platform_account_saved', actor, detail: { accountId: id, platform, status, enabled: Boolean(enabled) } })
    return rowToAccount(stmtGetAccount.get(id))
  }

  function saveAccount(input, actor = 'user') {
    return writeAccountInternal(input, true, actor)
  }

  function listAccounts({ includeDisabled = true } = {}) {
    const sql = includeDisabled
      ? 'SELECT * FROM platform_accounts ORDER BY platform ASC, is_default DESC, create_time ASC'
      : 'SELECT * FROM platform_accounts WHERE enabled = 1 ORDER BY platform ASC, is_default DESC, create_time ASC'
    return db.prepare(sql).all().map(rowToAccount)
  }

  function getAccount(id) {
    return rowToAccount(stmtGetAccount.get(String(id)))
  }

  function deleteAccount(id, actor = 'user') {
    const row = stmtGetAccount.get(String(id))
    if (!row) throw new Error('账号不存在')
    if (row.is_default) throw new Error('内置平台主账号槽位不可删除，可将其「启用」关闭以停用同步')
    db.prepare('DELETE FROM platform_accounts WHERE id = ?').run(String(id))
    appendAudit({ event: 'platform_account_deleted', actor, detail: { accountId: String(id), platform: row.platform } })
    return { ok: true, id: String(id) }
  }

  function matchJobForThread(jobPool, platform, { jobUrl, company, jobTitle }) {
    if (jobUrl) {
      const byUrl = jobPool.find(j => j.url && j.url === jobUrl && jobPlatformMatchesInbox(j.platform, platform))
      if (byUrl) return byUrl.id
    }
    const cn = String(company || '').toLowerCase().replace(/\s+/g, '')
    const jt = String(jobTitle || '').toLowerCase().replace(/\s+/g, '')
    if (cn.length < 3 && !jt) return ''
    let bestScore = 0
    let bestIds = []
    for (const j of jobPool) {
      if (!jobPlatformMatchesInbox(j.platform, platform)) continue
      const jc = String(j.company || '').toLowerCase().replace(/\s+/g, '')
      const jt2 = String(j.title || '').toLowerCase().replace(/\s+/g, '')
      let score = 0
      const companyHit = cn.length >= 3 && jc.length >= 3 && (jc.includes(cn) || cn.includes(jc))
      if (companyHit) score += (cn === jc ? 4 : 2)
      if (!companyHit) continue
      if (jt.length >= 3 && jt2.length >= 3 && (jt2.includes(jt) || jt.includes(jt2))) score += 4
      if (score > bestScore) { bestScore = score; bestIds = [j.id] } else if (score === bestScore && score > 0) bestIds.push(j.id)
    }
    return bestIds.length === 1 ? bestIds[0] : ''
  }

  function upsertInbox(payload = {}, { source = 'cua', actor = 'system' } = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('inbox payload 必须是对象 { accounts, threads }')
    const inAccounts = Array.isArray(payload.accounts) ? payload.accounts.slice(0, 50) : []
    const inThreads = Array.isArray(payload.threads) ? payload.threads.slice(0, 300) : []
    const ts = now()
    let accountsUpserted = 0
    let threadsCreated = 0
    let threadsUpdated = 0
    let messagesInserted = 0
    let autoLinked = 0
    let invalid = 0
    const threadIds = []
    const accountMap = new Map() // platform -> resolved default accountId

    db.exec('BEGIN')
    try {
      for (const raw of inAccounts) {
        const p = normalizeInboxPlatform(raw.platform)
        if (!p) { invalid += 1; continue }
        let targetId = raw.accountId && getAccount(raw.accountId) ? String(raw.accountId) : ''
        if (!targetId || getAccount(targetId)?.platform !== p) {
          const def = db.prepare('SELECT id FROM platform_accounts WHERE platform = ? AND is_default = 1 LIMIT 1').get(p)
          targetId = def?.id || p
        }
        const nextTs = Number(raw.lastCheckTime || ts)
        writeAccountInternal({
          id: targetId,
          platform: p,
          label: raw.label || undefined,
          accountName: raw.accountName && !/^(职位推荐|推荐|职位|我的简历)$/.test(String(raw.accountName).trim()) ? raw.accountName : undefined,
          status: raw.status || undefined,
          unreadCount: raw.unreadCount !== undefined ? raw.unreadCount : undefined,
          lastCheckTime: nextTs,
          lastSyncTime: ts,
          messageUrl: raw.messageUrl !== undefined ? raw.messageUrl : undefined,
          source: raw.source || source,
        }, false, actor)
        accountMap.set(p, targetId)
        accountsUpserted += 1
      }

      const jobPool = db.prepare("SELECT id, platform, title, company, url FROM jobs WHERE status != 'archived' LIMIT 1500").all()
      const stmtInsertMsg = db.prepare(`INSERT OR IGNORE INTO inbox_messages (id, thread_id, direction, content, msg_time, source, create_time)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)

      for (const raw of inThreads) {
        const p = normalizeInboxPlatform(raw.platform)
        if (!p) { invalid += 1; continue }
        let accountId = String(raw.accountId || '')
        if (!accountId || !getAccount(accountId) || getAccount(accountId).platform !== p) {
          accountId = accountMap.get(p) || db.prepare('SELECT id FROM platform_accounts WHERE platform = ? AND is_default = 1 LIMIT 1').get(p)?.id || p
        }
        const contactName = cleanText(raw.contactName, 60)
        const company = cleanText(raw.company, 120)
        const jobTitle = cleanText(raw.jobTitle, 160)
        const lastMessage = cleanMultiline(raw.lastMessage, 2000)
        const lastMessageAt = cleanText(raw.lastMessageAt, 40)
        const jobUrl = safeHttpUrlOrEmpty(raw.jobUrl)
        const rawExt = cleanText(raw.externalId, 140)
        const extKey = rawExt || (contactName || company || jobTitle
          ? `${contactName}|${company}|${jobTitle}`.toLowerCase().replace(/\s+/g, '')
          : `msg:${sha256(lastMessage.slice(0, 80)).slice(0, 16)}`)
        const id = `t-${sha256(`${p}|${accountId}|${extKey}`).slice(0, 30)}`
        const existing = stmtGetInboxThread.get(id)

        let jobId = existing?.job_id || ''
        let jobManual = existing?.job_manual || 0
        if (raw.jobId) {
          const explicit = getJob(String(raw.jobId))
          if (explicit) { jobId = explicit.id; jobManual = raw.manualLink ? 1 : jobManual }
        } else if (raw.unlinked === true) {
          jobId = ''
          jobManual = 0
        } else if (!jobManual) {
          const matched = matchJobForThread(jobPool, p, { jobUrl, company, jobTitle })
          if (matched) { if (!jobId) autoLinked += 1; jobId = matched }
        }

        const parsedTs = Number(raw.lastMessageTs) > 0 ? Number(raw.lastMessageTs) : parseInboxTime(lastMessageAt, ts)
        const lastMessageTs = parsedTs || (existing && existing.last_message === lastMessage ? existing.last_message_ts : ts - Number(raw.sortIndex || 0) * 60000)
        const unreadRaw = raw.unreadCount !== undefined ? Number(raw.unreadCount) : Number(existing?.unread_count || 0)
        const unreadCount = Number.isFinite(unreadRaw) ? Math.min(9999, Math.max(0, Math.round(unreadRaw))) : 0
        const finalJobUrl = jobUrl || existing?.job_url || ''
        const archived = raw.archived !== undefined ? (raw.archived ? 1 : 0) : (existing?.archived || 0)

        if (existing) {
          db.prepare(`UPDATE inbox_threads SET contact_name=?, company=?, job_title=?, job_id=?, job_manual=?, job_url=?, last_message=?,
            last_message_at=?, last_message_ts=?, unread_count=?, archived=?, last_sync_time=?, update_time=? WHERE id=?`)
            .run(contactName || existing.contact_name, company || existing.company, jobTitle || existing.job_title, jobId, jobManual,
              finalJobUrl, lastMessage || existing.last_message, lastMessageAt || existing.last_message_at, lastMessageTs,
              unreadCount, archived, ts, ts, id)
          threadsUpdated += 1
        } else {
          db.prepare(`INSERT INTO inbox_threads (id, platform, account_id, external_key, contact_name, company, job_title, job_id, job_manual,
            job_url, last_message, last_message_at, last_message_ts, unread_count, archived, source, first_seen_time, last_sync_time, create_time, update_time)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, p, accountId, extKey, contactName, company, jobTitle, jobId, jobManual, finalJobUrl, lastMessage, lastMessageAt,
              lastMessageTs, unreadCount, archived, cleanText(raw.source || source, 30) || 'cua', ts, ts, ts, ts)
          threadsCreated += 1
        }

        const msgs = Array.isArray(raw.messages) ? raw.messages.slice(0, 100) : []
        msgs.forEach((m, idx) => {
          const content = cleanMultiline(m?.content, 2000)
          if (!content) return
          const dir = VALID_MSG_DIRECTION.has(String(m?.direction || '')) ? String(m.direction) : 'unknown'
          const msgTime = cleanText(m?.msgTime, 40)
          const mid = `m-${sha256(`${id}|${dir}|${content}|${msgTime}${msgTime ? '' : ':' + idx}`).slice(0, 30)}`
          messagesInserted += Number(stmtInsertMsg.run(mid, id, dir, content, msgTime, source, ts).changes)
        })
        // Persist latest list preview as a bubble too, unless the full message batch already includes it.
        const lastFullContent = msgs.length ? String(msgs[msgs.length - 1]?.content || '').trim() : ''
        if (lastMessage && (!msgs.length || lastFullContent !== String(raw.lastMessage || '').trim())) {
          const dir = raw.lastDirection === 'out' ? 'out' : raw.lastDirection === 'in' ? 'in' : 'unknown'
          const mid = `m-${sha256(`${id}|${dir}|${lastMessage}|preview:${lastMessageAt}`).slice(0, 30)}`
          messagesInserted += Number(stmtInsertMsg.run(mid, id, dir, lastMessage, lastMessageAt, 'preview', ts).changes)
        }
        threadIds.push(id)
      }

      appendAudit({
        event: 'inbox_upserted', actor,
        detail: { source: cleanText(source, 30), accountsUpserted, threadsCreated, threadsUpdated, messagesInserted, autoLinked },
      })
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return { accountsUpserted, threadsCreated, threadsUpdated, threadsUpserted: threadsCreated + threadsUpdated, messagesInserted, autoLinked, invalid, threadIds: threadIds.slice(0, 200) }
  }

  function getInboxThread(id) {
    const r = db.prepare(`SELECT t.*, j.title AS linked_job_title, j.company AS linked_company FROM inbox_threads t
      LEFT JOIN jobs j ON j.id = t.job_id WHERE t.id = ?`).get(String(id))
    return rowToInboxThread(r)
  }

  function listInboxThreads({ platform = '', jobId = '', accountId = '', query = '', limit = 200 } = {}) {
    const cap = Math.min(500, Math.max(1, Math.trunc(Number(limit) || 200)))
    const clauses = ['1=1']
    const params = []
    if (platform) { clauses.push('t.platform = ?'); params.push(normalizeInboxPlatform(platform) || String(platform)) }
    if (jobId) { clauses.push('t.job_id = ?'); params.push(String(jobId)) }
    if (accountId) { clauses.push('t.account_id = ?'); params.push(String(accountId)) }
    if (query && String(query).trim()) {
      const q = `%${String(query).trim().slice(0, 80)}%`
      clauses.push('(t.contact_name LIKE ? OR t.company LIKE ? OR t.job_title LIKE ? OR t.last_message LIKE ? OR j.title LIKE ?)')
      params.push(q, q, q, q, q)
    }
    const rows = db.prepare(`SELECT t.*, j.title AS linked_job_title, j.company AS linked_company FROM inbox_threads t
      LEFT JOIN jobs j ON j.id = t.job_id WHERE ${clauses.join(' AND ')}
      ORDER BY t.unread_count > 0 DESC, t.last_message_ts DESC, t.update_time DESC LIMIT ?`).all(...params, cap)
    return rows.map(rowToInboxThread)
  }

  function listInboxMessages(threadId, { limit = 200 } = {}) {
    const cap = Math.min(500, Math.max(1, Math.trunc(Number(limit) || 200)))
    return db.prepare(`SELECT * FROM (
      SELECT rowid AS _rid, * FROM inbox_messages WHERE thread_id = ? ORDER BY rowid DESC LIMIT ?
    ) ORDER BY _rid ASC`).all(String(threadId), cap).map(rowToInboxMessage)
  }

  function linkInboxThread(threadId, jobId, actor = 'user') {
    const existing = getInboxThread(threadId)
    if (!existing) throw new Error('会话不存在')
    const jid = String(jobId || '').trim()
    if (jid && !getJob(jid)) throw new Error('关联的岗位不存在')
    db.prepare('UPDATE inbox_threads SET job_id = ?, job_manual = ?, update_time = ? WHERE id = ?').run(jid, jid ? 1 : 0, now(), String(threadId))
    appendAudit({ event: 'inbox_thread_linked', actor, jobId: jid, detail: { threadId: String(threadId), linked: Boolean(jid) } })
    return getInboxThread(threadId)
  }

  function markInboxThreadRead(threadId, actor = 'user') {
    const res = db.prepare('UPDATE inbox_threads SET unread_count = 0, update_time = ? WHERE id = ?').run(now(), String(threadId))
    if (res.changes !== 1) throw new Error('会话不存在')
    appendAudit({ event: 'inbox_thread_local_read', actor, detail: { threadId: String(threadId), scope: 'local_only' } })
    return getInboxThread(threadId)
  }

  function addInboxMessage({ threadId, direction = 'in', content = '', msgTime = '' }, actor = 'user') {
    const existing = getInboxThread(threadId)
    if (!existing) throw new Error('会话不存在')
    const text = cleanMultiline(content, 2000)
    if (!text) throw new Error('消息内容不能为空')
    const dir = VALID_MSG_DIRECTION.has(String(direction)) ? String(direction) : 'in'
    const ts = now()
    const id = `m-${randomUUID().replace(/-/g, '').slice(0, 28)}`
    const mt = cleanText(msgTime, 40) || new Date(ts).toTimeString().slice(0, 5)
    db.prepare('INSERT INTO inbox_messages (id, thread_id, direction, content, msg_time, source, create_time) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, existing.id, dir, text, mt, 'manual', ts)
    db.prepare('UPDATE inbox_threads SET last_message = ?, last_message_at = ?, last_message_ts = ?, update_time = ? WHERE id = ?')
      .run(text.slice(0, 1000), mt, ts, ts, existing.id)
    appendAudit({ event: 'inbox_manual_message', actor, jobId: existing.jobId || '', detail: { threadId: existing.id, direction: dir } })
    return rowToInboxMessage(db.prepare('SELECT * FROM inbox_messages WHERE id = ?').get(id))
  }

  function inboxSummary() {
    const totalRow = db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(unread_count), 0) AS u FROM inbox_threads').get()
    const unreadThreadsRow = db.prepare('SELECT COUNT(*) AS c FROM inbox_threads WHERE unread_count > 0').get()
    const byPlatform = {}
    for (const p of INBOX_PLATFORMS) byPlatform[p] = { threads: 0, unread: 0 }
    for (const r of db.prepare('SELECT platform, COUNT(*) AS c, COALESCE(SUM(unread_count), 0) AS u FROM inbox_threads GROUP BY platform').all()) {
      byPlatform[r.platform] = { threads: Number(r.c), unread: Number(r.u) }
    }
    const accTotal = Number(db.prepare('SELECT COUNT(*) AS c FROM platform_accounts WHERE enabled = 1').get()?.c || 0)
    const accOnline = Number(db.prepare("SELECT COUNT(*) AS c FROM platform_accounts WHERE enabled = 1 AND status = 'online'").get()?.c || 0)
    return {
      totalThreads: Number(totalRow?.c || 0),
      unreadThreads: Number(unreadThreadsRow?.c || 0),
      unreadTotal: Number(totalRow?.u || 0),
      byPlatform,
      onlineAccounts: accOnline,
      totalAccounts: accTotal,
    }
  }

  function setState(key, value) {
    const ts = now()
    // kv_state keeps credential-key redaction but allows long resume/template bodies (audit_log stays capped at 1000).
    db.prepare(`INSERT INTO kv_state (key, value_json, update_time) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, update_time = excluded.update_time`)
      .run(String(key), JSON.stringify(redactValue(value, 0, new WeakSet(), 20000, 200)), ts)
  }

  function stats() {
    const jobRows = db.prepare('SELECT status, COUNT(*) AS c FROM jobs GROUP BY status').all()
    const jobsByStatus = {}
    let jobTotal = 0
    for (const r of jobRows) { jobsByStatus[r.status] = Number(r.c); jobTotal += Number(r.c) }
    const taskRows = db.prepare('SELECT status, COUNT(*) AS c FROM tasks GROUP BY status').all()
    const tasksByStatus = {}
    let taskTotal = 0
    for (const r of taskRows) { tasksByStatus[r.status] = Number(r.c); taskTotal += Number(r.c) }
    const approvedEver = db.prepare(`SELECT COUNT(*) AS c FROM tasks WHERE decided_by = 'user' AND status IN ('approved', 'running', 'succeeded', 'failed', 'stopped')`).get()
    const rejectedEver = db.prepare(`SELECT COUNT(*) AS c FROM tasks WHERE status = 'rejected' AND decided_by = 'user'`).get()
    const approvals = Number(approvedEver?.c ?? 0)
    const rejections = Number(rejectedEver?.c ?? 0)
    const decided = approvals + rejections
    const drySuccess = db.prepare(`SELECT COUNT(*) AS c FROM tasks WHERE status = 'succeeded' AND mode = 'dry_run'`).get()
    const liveSuccess = db.prepare(`SELECT COUNT(*) AS c FROM tasks WHERE status = 'succeeded' AND mode = 'live'`).get()
    const favCount = db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE favorite = 1').get()
    return {
      jobTotal,
      jobsByStatus,
      tasksByStatus,
      taskTotal,
      favorites: Number(favCount?.c ?? 0),
      duplicatesTotal: Number(getState('stat_duplicates_total', 0)),
      approvalRate: decided > 0 ? Number((approvals / decided).toFixed(3)) : null,
      dryRunSucceeded: Number(drySuccess?.c ?? 0),
      liveSucceeded: Number(liveSuccess?.c ?? 0),
    }
  }

  function close() {
    try { db.close() } catch { /* already closed */ }
  }

  return {
    upsertJobs, getJob, listJobs, rescoreNew, updateJobDetail, setJobStatus, setFavorite, setTrackStatus, setNote,
    setSemanticScores, addInteraction, listInteractions, markInteractionStatus,
    createTask, getTask, listTasks, decideTask, markTaskRunning, finishTask, cancelPendingTasks,
    countLiveSucceededSince, appendAudit, listAudit, getState, setState, stats, close,
    saveAccount, getAccount, listAccounts, deleteAccount,
    upsertInbox, getInboxThread, listInboxThreads, listInboxMessages, linkInboxThread, markInboxThreadRead,
    addInboxMessage, inboxSummary,
  }
}
