// Aggregation facade shared by HTTP routes and agent tools, plus guarded HTTP handler.

import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { draftGreeting, normalizeProfile } from './match.js'
import { HttpError, readJsonBody, writeOk, writeError } from './http.js'
import { parsePasteText } from './text-parse.js'
import { mergeCityTable, normalizeCityCostRow } from './city-cost.js'
import { decorateJob, normalizeWeights, TRACK_STATUSES } from './rank.js'
import { createLocalAi, buildResumeText, DEFAULT_AI_SETTINGS } from './ai.js'
import { checkAttachmentFile, RESUME_FIELD_LABELS } from '../executor/assist.js'
import { createResumeRepo, DEFAULT_RESUME_ROOT } from './resume-repo.js'
import {
  listTemplateMetas, getTemplateMeta, buildPlatformTemplate, normalizeTemplateInput, validatePlatformTemplate,
  templateSyncFields, renderPlatformTemplateMarkdown, parsePlatformTemplateMarkdown, exportDraftRelPath,
} from './platform-templates.js'
import { buildResumeProfileFromParsed } from './resume-parse.js'
import { buildCandidateLevelMap } from './skill-level.js'
import { createDetailEnricher } from './detail-enrich.js'
import { createJobRecommender } from './recommend.js'

const DEFAULT_RESUME = {
  skills: [],
  advantages: '',
  summary: '',
  expectRole: '',
  expectCities: '',
  experiencesText: '',
  attachmentPath: '',
  skillsDetail: '',
  variant: '',
  sourceTitle: '',
  sourceUpdated: '',
}

const INBOX_PACKAGE_RE = /^job-hub-(?:inbox-[a-z0-9-]+|fill-results)-\d+\.json$/i

function normalizeResume(input = {}) {
  const cleanStr = (v, n) => String(v ?? '').trim().slice(0, n)
  const skills = Array.isArray(input.skills)
    ? [...new Set(input.skills.map(s => cleanStr(s, 30)).filter(Boolean))].slice(0, 80)
    : String(input.skills ?? '').split(/[,，、\n]/).map(s => s.trim()).filter(Boolean).slice(0, 80)
  return {
    skills,
    advantages: cleanStr(input.advantages, 3000),
    summary: cleanStr(input.summary, 2000),
    expectRole: cleanStr(input.expectRole, 80),
    expectCities: cleanStr(input.expectCities, 120),
    experiencesText: cleanStr(input.experiencesText, 6000),
    attachmentPath: cleanStr(input.attachmentPath, 500),
    skillsDetail: cleanStr(input.skillsDetail, 5000),
    variant: input.variant === 'java' ? 'java' : input.variant === 'agent' ? 'agent' : '',
    sourceTitle: cleanStr(input.sourceTitle, 120),
    sourceUpdated: cleanStr(input.sourceUpdated, 30),
  }
}

function resumeFieldsFromProfile(r) {
  return {
    advantages: r.advantages || r.summary || '',
    expectRole: r.expectRole || '',
    skillsText: (r.skills || []).join('、'),
  }
}

export function createHubApi({ store, collector, executor, defaultProfile = {}, resumeRepoRoot = DEFAULT_RESUME_ROOT, tmpDir = '', cuaStatusProvider = null, now = () => Date.now() } = {}) {
  if (!store.getState('profile', null)) store.setState('profile', normalizeProfile(defaultProfile))
  const localAi = createLocalAi()
  const jobRecommender = createJobRecommender({ localAi })
  const detailEnricher = createDetailEnricher({ store })
  const packageTmpDir = tmpDir || join(homedir(), '.dsh', 'tmp')

  let repo = null
  let repoInitError = ''
  try { repo = createResumeRepo({ resumeRoot: resumeRepoRoot || DEFAULT_RESUME_ROOT }) } catch (e) { repoInitError = String(e?.message || e).slice(0, 160) }

  function getProfile() {
    return normalizeProfile(store.getState('profile', defaultProfile) ?? {})
  }

  function getResumeProfile() {
    const saved = store.getState('resume_profile', null)
    const base = { ...DEFAULT_RESUME, skills: getProfile().keywords, advantages: getProfile().selfIntro }
    return normalizeResume(saved ? { ...base, ...saved } : base)
  }

  function getAiSettings() {
    const s = { ...DEFAULT_AI_SETTINGS, ...(store.getState('ai_settings', {}) || {}) }
    return { ollamaUrl: s.ollamaUrl, embedModel: s.embedModel, chatModel: s.chatModel }
  }

  let variantsCache = { at: 0, data: null }
  function getRepoVariants(force = false) {
    if (!repo) return { available: false, defaultVariant: 'agent', variants: {}, profileFacts: {}, error: repoInitError || '简历仓路径未配置' }
    const t = Date.now()
    if (!force && variantsCache.data && t - variantsCache.at < 10000) return variantsCache.data
    try {
      const data = repo.getVariants()
      variantsCache.data = data
      variantsCache.at = t
      return data
    } catch (e) {
      return { available: false, defaultVariant: 'agent', variants: {}, profileFacts: {}, error: String(e?.message || e).slice(0, 160) }
    }
  }

  // One-time auto-link to the recent handwritten resume repository (Agent v0.4 main / Java v0.3 fallback).
  try {
    if (!store.getState('resume_repo_seeded_v1', false)) {
      const vd = getRepoVariants(true)
      const v = vd.variants?.[vd.defaultVariant]
      if (v) {
        const built = buildResumeProfileFromParsed(v, { existing: getResumeProfile(), profile: getProfile(), pdfPath: v.pdfExists ? v.pdfPath : '' })
        const resume = normalizeResume(built)
        store.setState('resume_profile', resume)
        const p = getProfile()
        const keywords = [...new Set([...(p.keywords || []), ...resume.skills])].slice(0, 60)
        store.setState('profile', normalizeProfile({ ...p, keywords }))
        store.rescoreNew({ ...p, keywords })
        store.appendAudit({ event: 'resume_auto_linked_from_repo', actor: 'system', detail: { variant: resume.variant, title: resume.sourceTitle, skillsCount: resume.skills.length } })
      }
      store.setState('resume_repo_seeded_v1', true)
    }
  } catch { /* repo sync is best-effort at startup; manual sync button remains available */ }

  function rankOptions() {
    const r = getResumeProfile()
    const p = getProfile()
    const seen = new Set()
    const userSkills = []
    for (const s of [...(r.skills || []), ...(p.keywords || [])]) {
      const k = String(s).toLowerCase()
      if (s && !seen.has(k)) { seen.add(k); userSkills.push(s) }
    }
    return {
      userSkills,
      userSkillLevels: buildCandidateLevelMap(r.skillsDetail || '', r.skills || [], p.keywords || []),
      cityTable: mergeCityTable(store.getState('city_cost_overrides', {})),
      weights: store.getState('rank_weights', undefined) || undefined,
    }
  }

  function saveProfile(input) {
    const profile = normalizeProfile(input)
    store.setState('profile', profile)
    const rescored = store.rescoreNew(profile)
    store.appendAudit({ event: 'profile_updated', actor: 'user', detail: { rescored } })
    return { profile, rescored }
  }

  function saveResumeProfile(input) {
    const resume = normalizeResume(input)
    store.setState('resume_profile', resume)
    store.appendAudit({ event: 'resume_profile_saved', actor: 'user', detail: { skillsCount: resume.skills.length } })
    return resume
  }

  function getPlatformTemplatesMap() {
    const saved = store.getState('platform_templates', {}) || {}
    const vd = getRepoVariants()
    const r = getResumeProfile()
    const activeKey = r.variant || vd.defaultVariant || 'agent'
    const fallbackVariant = {
      variant: r.variant || 'agent',
      variantLabel: r.variant === 'java' ? 'Java 保底版' : 'Agent 主投版',
      expectRole: r.expectRole,
      advantages: r.advantages || r.summary,
      skills: r.skills,
      skillsDetail: r.skillsDetail || (r.skills || []).join('、'),
      projects: [],
    }
    const out = {}
    for (const meta of listTemplateMetas()) {
      if (saved[meta.key] && typeof saved[meta.key] === 'object') {
        out[meta.key] = normalizeTemplateInput(meta.key, saved[meta.key])
      } else {
        // Before first in-plugin save, honor an existing exported draft in agent/drafts/ so file & library match.
        try {
          if (repo) {
            const draftFile = repo.readFile(exportDraftRelPath(meta.key))
            if (draftFile.templateExport) {
              out[meta.key] = parsePlatformTemplateMarkdown(draftFile.content, meta.key)
              continue
            }
          }
        } catch { /* no repo draft yet -> generate from resume variant */ }
        const variantData = vd.variants?.[activeKey] || vd.variants?.agent || vd.variants?.java || fallbackVariant
        out[meta.key] = buildPlatformTemplate(meta.key, variantData, { profile: getProfile() })
      }
    }
    return out
  }

  function getResumeVariantsSummary() {
    const vd = getRepoVariants()
    const out = []
    for (const key of ['agent', 'java']) {
      const v = vd.variants?.[key]
      if (!v) continue
      out.push({
        key,
        label: v.variantLabel,
        title: v.title,
        updated: v.updated,
        source: v.source,
        expectRole: v.expectRole,
        relPath: v.relPath,
        pdfRelPath: v.pdfRelPath,
        pdfExists: v.pdfExists,
        skillCount: (v.skills || []).length,
        projectCount: (v.projects || []).length,
      })
    }
    return { available: Boolean(vd.available), defaultVariant: vd.defaultVariant || 'agent', items: out }
  }

  let pkgScanCache = { at: 0, list: [] }
  const failedPkgKeys = new Set()
  let lastAutoInboxAt = 0

  function importedPackagesMap() {
    return store.getState('inbox_imported_files', {}) || {}
  }

  function listInboxPackages(force = false) {
    const t = Date.now()
    if (!force && t - pkgScanCache.at < 3000) return pkgScanCache.list
    let names = []
    try { names = readdirSync(packageTmpDir).filter(n => INBOX_PACKAGE_RE.test(n)) } catch { names = [] }
    const importedMap = importedPackagesMap()
    const items = []
    for (const name of names.slice(0, 200)) {
      try {
        const st = statSync(join(packageTmpDir, name))
        if (!st.isFile() || st.size > 2 * 1024 * 1024) continue
        items.push({ fileName: name, mtime: st.mtimeMs, size: st.size, imported: importedMap[name] === st.mtimeMs, failed: failedPkgKeys.has(`${name}:${st.mtimeMs}`) })
      } catch { /* skip vanished temp file */ }
    }
    items.sort((a, b) => b.mtime - a.mtime)
    pkgScanCache = { at: t, list: items.slice(0, 10) }
    return pkgScanCache.list
  }

  function markPackageImported(fileName, mtime) {
    const cur = importedPackagesMap()
    cur[fileName] = mtime
    const pruned = Object.fromEntries(Object.entries(cur).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 60))
    store.setState('inbox_imported_files', pruned)
    pkgScanCache.at = 0
  }

  function importInboxPackage(fileName, actor = 'user') {
    const name = String(fileName || '')
    if (name !== basename(name) || !INBOX_PACKAGE_RE.test(name)) {
      throw new HttpError(400, 'invalid_package_name', '非法的同步包文件名')
    }
    const full = join(packageTmpDir, name)
    let st
    try { st = statSync(full) } catch { throw new HttpError(404, 'package_not_found', '同步包文件不存在') }
    if (!st.isFile() || st.size <= 0 || st.size > 2 * 1024 * 1024) throw new HttpError(400, 'bad_package_size', '同步包为空或超过 2MB 上限')
    let payload
    try { payload = JSON.parse(readFileSync(full, 'utf8')) } catch { throw new HttpError(400, 'bad_package_json', '同步包 JSON 解析失败') }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || (!Array.isArray(payload.threads) && !Array.isArray(payload.accounts) && !Array.isArray(payload.results))) {
      throw new HttpError(400, 'bad_package_shape', '同步包必须包含 accounts、threads 或 results 数组')
    }
    if (name.startsWith('job-hub-fill-results-') || payload.kind === 'job-hub-fill') {
      const clean = payload.results.slice(0, 20).map(r => ({
        platform: String(r.platform || '').slice(0, 20),
        field: String(r.field || '').slice(0, 30),
        status: String(r.status || '').slice(0, 40),
        beforeLen: Number(r.beforeLen) || 0,
        afterLen: Number(r.afterLen) || 0,
        message: String(r.message || '').slice(0, 300),
        screenshotFiles: Array.isArray(r.screenshotFiles) ? r.screenshotFiles.filter(f => /^cua-fill-[a-zA-Z0-9-]+\.png$/.test(String(f))).slice(0, 4) : [],
        triggerLabel: String(r.triggerLabel || '').slice(0, 40),
      }))
      const incomingTs = Number(payload.createdAt || st.mtimeMs) || Date.now()
      const prevState = store.getState('last_cua_fill_results', null) || {}
      // Monotonic latest-wins: out-of-order auto-import of older packages in tmp must never overwrite newer results.
      if (incomingTs >= Number(prevState.updatedAt || 0)) {
        store.setState('last_cua_fill_results', { updatedAt: incomingTs, results: clean })
      }
      store.appendAudit({ event: 'cua_fill_results_imported', actor: actor === 'user' ? 'user' : 'system', detail: { count: clean.length, appliedLatest: incomingTs >= Number(prevState.updatedAt || 0) } })
      markPackageImported(name, st.mtimeMs)
      return { fileName: name, kind: 'fill-results', result: { resultsUpserted: clean.length, threadsCreated: 0, threadsUpdated: 0 } }
    }
    const result = store.upsertInbox(payload, { source: payload.source || 'cua-file', actor: actor === 'user' ? 'user' : 'system' })
    markPackageImported(name, st.mtimeMs)
    return { fileName: name, result }
  }

  function maybeAutoImportInboxPackages() {
    const t = now()
    if (t - lastAutoInboxAt < 3500) return
    lastAutoInboxAt = t
    try {
      const list = listInboxPackages(true)
      for (const item of list) {
        const key = `${item.fileName}:${item.mtime}`
        if (item.imported || failedPkgKeys.has(key)) continue
        if (t - item.mtime < 300) continue // let concurrent CUA file write settle
        try { importInboxPackage(item.fileName, 'system') } catch (e) {
          failedPkgKeys.add(key)
          store.appendAudit({ event: 'inbox_package_failed', actor: 'system', detail: { fileName: item.fileName, error: String(e?.message || e).slice(0, 180) } })
          pkgScanCache.at = 0
        }
      }
    } catch { /* temp dir unavailable is non-fatal */ }
  }

  async function getBrowserSyncStatus() {
    let edgeRunning = false
    try {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq msedge.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 2500, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      edgeRunning = /msedge\.exe/i.test(out)
    } catch {}
    let cua = { available: false, note: '未挂载 cuaStatusProvider（CUA 仍可由 Agent 工具执行）' }
    if (typeof cuaStatusProvider === 'function') {
      try {
        const raw = await cuaStatusProvider()
        cua = { available: true, ...(raw && typeof raw === 'object' ? raw : { state: raw }) }
      } catch (e) { cua = { available: false, note: String(e?.message || e).slice(0, 120) } }
    }
    return {
      ok: true, edgeRunning, cua, autoImport: true, tmpDir: packageTmpDir, checkedAt: Date.now(),
      cuaModuleUrl: new URL('./cua-live-loop.js', import.meta.url).href,
    }
  }

  function importResumeFromRepo(variantKey = 'agent') {
    const vd = getRepoVariants(true)
    const v = vd.variants?.[variantKey] || vd.variants?.agent || vd.variants?.java
    if (!v) throw new HttpError(404, 'resume_variant_not_found', '简历仓未找到定稿样张（handwritten/resume-agent-*.md 或 resume-java-*.md）')
    const built = buildResumeProfileFromParsed(v, { existing: getResumeProfile(), profile: getProfile(), pdfPath: v.pdfExists ? v.pdfPath : '' })
    const resume = saveResumeProfile(built)
    const p = getProfile()
    const keywords = [...new Set([...(p.keywords || []), ...resume.skills])].slice(0, 60)
    saveProfile({ ...p, keywords })
    store.appendAudit({ event: 'resume_imported_from_repo', actor: 'user', detail: { variant: v.variant, path: v.relPath, skillsCount: resume.skills.length } })
    return { resumeProfile: resume, variant: v.variant, title: v.title, relPath: v.relPath, pdfInfo: checkAttachmentFile(resume.attachmentPath) }
  }

  function getResumeRepoOverview() {
    if (!repo) return { available: false, resumeDir: resumeRepoRoot, error: repoInitError || '简历仓库不可用', files: [], changes: [], commits: [], dirtyCount: 0 }
    return repo.getOverview()
  }

  function getRepoVariantsFull() {
    return getRepoVariants(true)
  }

  function readRepoFile(relPath, opts = {}) {
    if (!repo) throw new HttpError(500, 'repo_unavailable', '简历仓库不可用')
    return repo.readFile(relPath, opts)
  }

  function getRepoDiff(relPath) {
    if (!repo) throw new HttpError(500, 'repo_unavailable', '简历仓库不可用')
    return repo.getFileDiff(relPath)
  }

  function readRepoBinary(relPath) {
    if (!repo) throw new HttpError(500, 'repo_unavailable', '简历仓库不可用')
    return repo.readBinary(relPath)
  }

  function saveRepoDraft(body = {}) {
    if (!repo) throw new HttpError(500, 'repo_unavailable', '简历仓库不可用')
    const saved = repo.saveFile({ path: String(body.path || ''), content: body.content, expectedSha256: String(body.expectedSha256 || '') })
    variantsCache.at = 0
    store.appendAudit({ event: 'resume_repo_draft_saved', actor: 'user', detail: { path: saved.path, size: saved.size } })
    return saved
  }

  function openRepoFolder(relPath) {
    if (!repo) throw new HttpError(500, 'repo_unavailable', '简历仓库不可用')
    const r = repo.openFolder(relPath)
    store.appendAudit({ event: 'resume_repo_folder_opened', actor: 'user', detail: { path: String(relPath || '') } })
    return r
  }

  function isKnownTemplatePlatform(key) {
    return listTemplateMetas().some(m => m.key === key)
  }

  function buildTemplateDraft(platformKey, variantKey = '') {
    const key = String(platformKey || 'boss')
    if (!isKnownTemplatePlatform(key)) throw new HttpError(400, 'unknown_platform', `未知平台：${key}`)
    const meta = getTemplateMeta(key)
    const vd = getRepoVariants(true)
    const variants = vd.variants || {}
    const chosenKey = variantKey === 'java' ? 'java' : variantKey === 'agent' ? 'agent' : (getResumeProfile().variant || vd.defaultVariant || 'agent')
    const variantData = variants[chosenKey] || variants.agent || variants.java || {
      variant: chosenKey === 'java' ? 'java' : 'agent',
      variantLabel: chosenKey === 'java' ? 'Java 保底版' : 'Agent 主投版',
      expectRole: getResumeProfile().expectRole,
      advantages: getResumeProfile().advantages,
      skills: getResumeProfile().skills,
      skillsDetail: getResumeProfile().skillsDetail || getResumeProfile().skills.join('、'),
      projects: [],
    }
    const template = buildPlatformTemplate(meta.key, variantData, { profile: getProfile(), existing: getPlatformTemplatesMap()[meta.key] })
    return { template, validation: validatePlatformTemplate(meta.key, template), variantAvailable: Object.keys(variants) }
  }

  function savePlatformTemplate({ platformKey, template, exportMarkdown = false }) {
    const key = String(platformKey || 'boss')
    if (!isKnownTemplatePlatform(key)) throw new HttpError(400, 'unknown_platform', `未知平台：${key}`)
    const norm = normalizeTemplateInput(key, template || {})
    const all = store.getState('platform_templates', {}) || {}
    store.setState('platform_templates', { ...all, [key]: norm })
    let exportedPath = ''
    if (exportMarkdown) {
      if (!repo) throw new HttpError(500, 'repo_unavailable', '简历仓库不可用，无法导出到仓库草稿区')
      const rel = exportDraftRelPath(key)
      repo.saveFile({ path: rel, content: renderPlatformTemplateMarkdown(key, norm), overwrite: true })
      exportedPath = rel
      store.appendAudit({ event: 'platform_template_exported', actor: 'user', detail: { platform: key, path: rel, variant: norm.variant } })
    }
    store.appendAudit({ event: 'platform_template_saved', actor: 'user', detail: { platform: key, variant: norm.variant, exportMarkdown: Boolean(exportMarkdown) } })
    return { template: norm, validation: validatePlatformTemplate(key, norm), exportedPath }
  }

  function importTemplateFromRepo(relPath) {
    const file = readRepoFile(relPath)
    if (!file.templateExport) throw new HttpError(400, 'not_template_markdown', '该 Markdown 不是求职助手导出的平台模板格式（缺少字段标记）')
    const parsed = parsePlatformTemplateMarkdown(file.content)
    return savePlatformTemplate({ platformKey: parsed.platform, template: parsed, exportMarkdown: false })
  }

  function getState() {
    maybeAutoImportInboxPackages()
    const opts = rankOptions()
    const rawJobs = store.listJobs({ limit: 600 })
    const decorated = rawJobs.map(j => decorateJob(j, opts))
    const nonArchived = decorated.filter(j => j.status !== 'archived').slice().sort((a, b) => b.rank.overall - a.rank.overall || b.score - a.score)
    const posMap = new Map(nonArchived.map((j, i) => [j.id, i + 1]))
    const jobs = decorated.map(j => ({ ...j, rankPos: j.status === 'archived' ? null : (posMap.get(j.id) ?? null) }))
    const resumeProfile = getResumeProfile()
    return {
      jobs,
      tasks: store.listTasks({ limit: 100 }),
      stats: store.stats(),
      sources: collector.listSources(),
      sourceHealth: store.getState('source_health', {}),
      monitors: typeof collector.listMonitors === 'function' ? collector.listMonitors() : [],
      monitorHealth: store.getState('monitor_health', {}),
      platformCooldown: store.getState('platform_cooldown', {}),
      platformCatalog: collector.platformCatalog ?? [],
      executor: executor.getStatus(),
      profile: getProfile(),
      resumeProfile,
      attachmentInfo: checkAttachmentFile(resumeProfile.attachmentPath),
      cityTable: opts.cityTable,
      cityOverrides: store.getState('city_cost_overrides', {}),
      rankWeights: normalizeWeights(opts.weights || {}),
      trackStatuses: TRACK_STATUSES,
      aiSettings: getAiSettings(),
      semanticInfo: store.getState('semantic_info', null),
      interactions: store.listInteractions({ limit: 100 }),
      audit: store.listAudit({ limit: 80 }),
      accounts: typeof store.listAccounts === 'function' ? store.listAccounts() : [],
      inboxThreads: typeof store.listInboxThreads === 'function' ? store.listInboxThreads({ limit: 200 }) : [],
      inboxSummary: typeof store.inboxSummary === 'function' ? store.inboxSummary() : { unreadTotal: 0, totalThreads: 0, byPlatform: {} },
      lastCuaFillResults: store.getState('last_cua_fill_results', null),
      inboxPackages: listInboxPackages(),
      platformTemplates: getPlatformTemplatesMap(),
      templateMetas: listTemplateMetas(),
      resumeVariants: getResumeVariantsSummary(),
    }
  }

  function createUserTask({ jobId, greeting }) {
    const job = store.getJob(jobId)
    if (!job) throw new HttpError(404, 'job_not_found', 'job not found')
    const text = String(greeting ?? '').trim() || draftGreeting(job, getProfile())
    const mode = executor.getStatus().dryRun ? 'dry_run' : 'live'
    return store.createTask({ jobId: job.id, greeting: text, mode, actor: 'user' })
  }

  function archiveJob(jobId) {
    const job = store.getJob(jobId)
    if (!job) throw new HttpError(404, 'job_not_found', 'job not found')
    if (job.status === 'executing') throw new HttpError(409, 'job_busy', 'job is currently executing')
    store.setJobStatus(job.id, 'archived')
    store.appendAudit({ event: 'job_archived', actor: 'user', detail: { jobId: job.id } })
    return store.getJob(job.id)
  }

  function stageCuaResumeTask({ platformKey, fields, saveOnline = false, fieldKey = 'advantages' }) {
    const key = getTemplateMeta(platformKey).key
    const values = {}
    for (const f of fields) values[f.field] = String(f.value || '').trim()
    const fk = fieldKey === 'skillsText' ? 'skillsText' : 'advantages'
    const stamp = Date.now()
    const fileName = `job-hub-cua-task-${stamp}.json`
    writeFileSync(join(packageTmpDir, fileName), JSON.stringify({
      kind: 'job-hub-cua-resume-task', platformKey: key, fieldKey: fk,
      fieldsByPlatform: { [key]: values }, createdAt: stamp,
    }, null, 2), 'utf8')
    const saveFlag = Boolean(saveOnline)
    const liveLoopUrl = new URL('./cua-live-loop.js', import.meta.url).href
    const prompt = [
      '请加载 computer-use 与 job-hub 技能后执行以下 CUA 简历填入任务（独立新窗口、不碰你其他窗口、增量摘要验证、不点发送或公开）。前提：脚本需在独立 cua_run_code 沙箱中运行；若当前会话是 ptc 智能体模式（无 cua_run_code 工具，只有 run_code 内的 tools.cua 单步 RPC），请提示用户切换到 standard 传统模式会话再执行，不要在 ptc 里直接跑。确认具备 cua_run_code 工具后执行：',
      `const mod = await import(${JSON.stringify(liveLoopUrl)} + '?v=' + Date.now())`,
      `const r = await mod.runResumeClosedLoop(cua, { taskFile: '${fileName}', fieldKey: '${fk}', overwriteNonEmpty: ${saveFlag} })`,
      `inspect(r)`,
      '完成后只需回复各平台 status（结果包会自动被求职面板导入并显示状态与截图）。',
    ].join('\n')
    store.appendAudit({ event: 'cua_resume_task_staged', actor: 'user', detail: { platformKey: key, fieldKey: fk, saveOnline: saveFlag, fieldCount: fields.length } })
    return { fileName, prompt }
  }

  function resumeTemplateOrProfileFields(platformKey, useTemplate = false, passedTemplate = null) {
    const meta = getTemplateMeta(platformKey)
    if (useTemplate) {
      const tpl = passedTemplate ? normalizeTemplateInput(meta.key, passedTemplate) : getPlatformTemplatesMap()[meta.key]
      return templateSyncFields(meta.key, tpl)
    }
    const fields = resumeFieldsFromProfile(getResumeProfile())
    return [
      { field: 'advantages', label: '个人优势 / 自我评价', labels: RESUME_FIELD_LABELS.advantages, value: fields.advantages, charCount: fields.advantages.length, maxChars: 1000 },
      { field: 'expectRole', label: '期望职位', labels: RESUME_FIELD_LABELS.expectRole, value: fields.expectRole, charCount: fields.expectRole.length, maxChars: 80 },
      { field: 'skillsText', label: '技能标签 / 专业技能', labels: RESUME_FIELD_LABELS.skillsText, value: fields.skillsText, charCount: fields.skillsText.length, maxChars: 2000 },
    ]
  }

  async function runAi(call, errPrefix) {
    try { return await call() } catch (err) {
      throw new HttpError(502, 'ollama_unavailable', `${errPrefix}：${String(err?.message ?? err).slice(0, 200)}（本地 Ollama 未就绪不影响关键词匹配与排名）`)
    }
  }

  function enrichJobDetailBatch(jobIds = []) {
    return detailEnricher.enrichBatch(jobIds, { profile: getProfile(), actor: 'user' })
  }

  async function recommendInterest({ limit = 30, includeSeen = false } = {}) {
    const all = store.listJobs({ limit: 1000 })
    const settings = getAiSettings()
    const r = await runAi(
      () => jobRecommender.interestRecommend({ jobs: all, limit: Math.min(100, Math.max(1, Number(limit) || 30)), includeSeen: Boolean(includeSeen), settings }),
      '兴趣向量推荐失败',
    )
    const opts = rankOptions()
    r.items = (r.items || []).map(it => ({ ...decorateJob(it.job, opts), recScore: it.recScore, similarity: it.similarity, reasonText: it.reasonText }))
    return r
  }

  async function searchRecommend({ seedJobIds = [], queryText = '', personalized = true, limit = 30 } = {}) {
    const all = store.listJobs({ limit: 1000 })
    const settings = getAiSettings()
    const r = await runAi(
      () => jobRecommender.searchSimilar({ jobs: all, seedJobIds, queryText, personalized, limit: Math.min(100, Math.max(1, Number(limit) || 30)), settings }),
      '岗位向量搜索失败',
    )
    const opts = rankOptions()
    r.items = (r.items || []).map(it => ({ ...decorateJob(it.job, opts), recScore: it.recScore, similarity: it.similarity, reasonText: it.reasonText }))
    return r
  }

  return {
    getState, getProfile, saveProfile, createUserTask, archiveJob, enrichJobDetailBatch, recommendInterest, searchRecommend,
    saveResumeProfile, getResumeProfile, getAiSettings, localAi, runAi, resumeFieldsFromProfile,
    getPlatformTemplatesMap, getResumeVariantsSummary, importResumeFromRepo, getRepoVariantsFull,
    getResumeRepoOverview, readRepoFile, getRepoDiff, readRepoBinary, saveRepoDraft, openRepoFolder,
    buildTemplateDraft, savePlatformTemplate, importTemplateFromRepo, stageCuaResumeTask,
    importInboxPackage, listInboxPackages, getBrowserSyncStatus, resumeTemplateOrProfileFields,
  }
}

export function createHttpHandler({ api, store, collector, executor, connection, basePath = '/api/dsh-job-hub' }) {
  return async function handler(req, res) {
    const rejection = connection?.requestRejection?.(req)
    if (rejection !== undefined && rejection !== null) {
      res.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
      return
    }

    const method = req.method || 'GET'
    const url = new URL(req.url || '/', 'http://localhost')
    const sub = url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) : '__outside__'

    try {
      if (sub === '/state' && method === 'GET') return writeOk(res, api.getState())
      if (sub === '/bridge-health' && method === 'GET') return writeOk(res, await executor.healthCheck())
      if (sub === '/ai/health' && method === 'GET') return writeOk(res, await api.localAi.health())
      if (sub === '/recommend/interest' && method === 'GET') {
        return writeOk(res, await api.recommendInterest({
          limit: Number(url.searchParams.get('limit')) || 30,
          includeSeen: url.searchParams.get('includeSeen') === '1',
        }))
      }
      if (sub === '/inbox/status' && method === 'GET') return writeOk(res, await api.getBrowserSyncStatus())
      if (sub === '/inbox/packages' && method === 'GET') return writeOk(res, { packages: api.listInboxPackages(true) })
      if (sub === '/inbox/messages' && method === 'GET') {
        const threadId = url.searchParams.get('threadId') || ''
        const thread = store.getInboxThread(threadId)
        if (!thread) throw new HttpError(404, 'thread_not_found', '会话不存在')
        return writeOk(res, { thread, messages: store.listInboxMessages(threadId, { limit: 300 }) })
      }
      if (sub === '/inbox/threads' && method === 'GET') {
        return writeOk(res, {
          threads: store.listInboxThreads({
            platform: url.searchParams.get('platform') || '',
            jobId: url.searchParams.get('jobId') || '',
            accountId: url.searchParams.get('accountId') || '',
            query: url.searchParams.get('q') || '',
            limit: Number(url.searchParams.get('limit')) || 200,
          }),
        })
      }
      if (sub === '/repo/overview' && method === 'GET') return writeOk(res, api.getResumeRepoOverview())
      if (sub === '/repo/variants' && method === 'GET') return writeOk(res, api.getRepoVariantsFull())
      if (sub === '/repo/file' && method === 'GET') {
        return writeOk(res, api.readRepoFile(url.searchParams.get('path') || '', { includeDiff: false }))
      }
      if (sub === '/repo/diff' && method === 'GET') return writeOk(res, api.getRepoDiff(url.searchParams.get('path') || ''))
      if (sub === '/repo/file-raw' && method === 'GET') {
        const bin = api.readRepoBinary(url.searchParams.get('path') || '')
        res.writeHead(200, {
          'content-type': bin.mime,
          'content-length': String(bin.size),
          'cache-control': 'private, max-age=15',
          'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(bin.fileName)}`,
        })
        res.end(bin.buffer)
        return
      }
      if (sub === '/screenshot' && method === 'GET') {
        const taskId = url.searchParams.get('taskId') || ''
        const file = url.searchParams.get('file') || ''
        let png = null
        if (taskId) png = executor.readTaskScreenshot(taskId)
        else if (file && typeof executor.readScreenshotBySafeName === 'function') png = executor.readScreenshotBySafeName(file)
        if (!png) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('not found')
          return
        }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
        res.end(png)
        return
      }

      const postRoutes = {
        '/collect': async b => b.sourceId
          ? collector.collectSource(String(b.sourceId), { force: Boolean(b.force) })
          : collector.collectAll({ force: Boolean(b.force) }),
        '/sources': b => collector.saveSources(b.sources),
        '/import': b => collector.importItems(b.items, { platform: b.platform ? String(b.platform) : '' }),
        '/parse-text': b => {
          const text = String(b.text ?? '')
          if (text.length > 200000) throw new HttpError(413, 'text_too_large', '粘贴文本过长（上限 20 万字符）')
          const items = parsePasteText(text, { platform: b.platform ? String(b.platform).slice(0, 30) : 'paste' })
          if (!items.length) throw new HttpError(400, 'parse_empty', '未解析到有效岗位；多个岗位请用「## 岗位名」分段')
          const r = store.upsertJobs(items, { profile: api.getProfile(), source: 'paste-text' })
          return { parsedCount: items.length, inserted: r.inserted, updated: r.updated, duplicates: r.duplicates, invalid: r.invalid }
        },
        '/profile': b => api.saveProfile(b.profile ?? {}),
        '/resume/profile': b => api.saveResumeProfile(b.resumeProfile ?? {}),
        '/resume/import-repo': b => api.importResumeFromRepo(String(b.variant || 'agent')),
        '/resume/preview': b => {
          const platformKey = getTemplateMeta(String(b.platformKey || 'boss')).key
          const fields = api.resumeTemplateOrProfileFields(platformKey, Boolean(b.useTemplate), b.template || null)
          return {
            platformKey,
            source: b.useTemplate ? 'template' : 'profile',
            fields,
            note: b.useTemplate
              ? '使用平台简历模板草稿字段；填入时仅匹配可见文本输入框（下拉/只读跳过），绝不点击保存/发布。'
              : '填入时自动按标签匹配当前激活标签页的可见输入框（只读控件跳过）；未命中的字段可点「复制」手动粘贴。绝不自动点击保存/发布按钮。',
          }
        },
        '/resume/sync-fill': async b => {
          const platformKey = String(b.platformKey || '')
          const fields = api.resumeTemplateOrProfileFields(platformKey, Boolean(b.useTemplate), b.template || null)
          const nonEmpty = fields.filter(f => String(f.value || '').trim())
          if (!nonEmpty.length) {
            return { ok: true, empty: true, simulated: executor.getStatus().dryRun, heldBeforeSave: true, message: '当前同步字段均为空，已跳过浏览器操作。请先在「简历中心」同步定稿简历画像或编辑平台模板。' }
          }
          const isDry = executor.getStatus().dryRun
          const preferCua = b.channel === 'cua' || b.preferCua || (executor.getStatus().transport || 'webbridge') === 'cua'
          if (!isDry && preferCua) {
            const staged = api.stageCuaResumeTask({ platformKey, fields: nonEmpty, saveOnline: Boolean(b.saveOnline), fieldKey: String(b.fieldKey || 'advantages') })
            return {
              ok: true, channel: 'cua', cuaHandoff: true, simulated: false, heldBeforeSave: !b.saveOnline,
              prompt: staged.prompt, taskFileName: staged.fileName,
              message: '默认通道为 CUA（不依赖 WebBridge）。已生成 CUA 填入任务包：点击下方「复制 CUA 填入指令」发给 DSH 会话执行；完成后结果与截图会自动回传到本页。',
            }
          }
          return executor.resumeFill({ platformKey, values: api.resumeFieldsFromProfile(api.getResumeProfile()), fields: nonEmpty })
        },
        '/repo/save': b => api.saveRepoDraft(b),
        '/repo/open-folder': b => api.openRepoFolder(String(b.path || '')),
        '/templates/build': b => api.buildTemplateDraft(String(b.platformKey || 'boss'), String(b.variant || '')),
        '/templates/save': b => api.savePlatformTemplate({ platformKey: String(b.platformKey || 'boss'), template: b.template, exportMarkdown: Boolean(b.exportMarkdown) }),
        '/templates/import-repo': b => api.importTemplateFromRepo(String(b.path || '')),
        '/accounts/save': b => store.saveAccount(b.account || b, 'user'),
        '/accounts/delete': b => store.deleteAccount(String(b.id || ''), 'user'),
        '/inbox/import': b => store.upsertInbox(b.payload || b, { source: 'manual-api', actor: 'user' }),
        '/inbox/import-package': b => b.fileName
          ? api.importInboxPackage(String(b.fileName), 'user')
          : (() => {
              const list = api.listInboxPackages(true)
              if (!list.length) throw new HttpError(404, 'no_packages', '本地暂无 job-hub-inbox 同步包；请先按「同步引导」用 CUA 采集')
              return api.importInboxPackage(list[0].fileName, 'user')
            })(),
        '/inbox/link-job': b => store.linkInboxThread(String(b.threadId || ''), String(b.jobId || ''), 'user'),
        '/inbox/read-local': b => store.markInboxThreadRead(String(b.threadId || ''), 'user'),
        '/inbox/messages/add': b => store.addInboxMessage({ threadId: String(b.threadId || ''), direction: String(b.direction || 'in'), content: String(b.content || ''), msgTime: String(b.msgTime || '') }, 'user'),
        '/inbox/threads/create': b => {
          const content = String(b.content || '').trim().slice(0, 2000)
          if (!content) throw new HttpError(400, 'empty_content', '首条消息内容不能为空')
          const dir = b.direction === 'out' ? 'out' : 'in'
          const contactName = String(b.contactName || '').trim().slice(0, 60)
          const company = String(b.company || '').trim().slice(0, 120)
          const jobTitle = String(b.jobTitle || '').trim().slice(0, 160)
          const externalId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          const r = store.upsertInbox({
            threads: [{
              platform: String(b.platform || 'boss'), externalId, contactName, company, jobTitle,
              jobId: String(b.jobId || ''), manualLink: Boolean(b.jobId),
              lastMessage: content, lastMessageAt: '刚刚', lastMessageTs: Date.now(),
              lastDirection: dir, unreadCount: 0,
              messages: [{ direction: dir, content, msgTime: '' }],
            }],
          }, { source: 'manual', actor: 'user' })
          const threadId = r.threadIds[0]
          store.appendAudit({ event: 'inbox_manual_thread_created', actor: 'user', jobId: String(b.jobId || ''), detail: { threadId } })
          return { thread: store.getInboxThread(threadId), result: r }
        },
        '/chat/prepare': async b => {
          const job = store.getJob(String(b.jobId || ''))
          if (!job) throw new HttpError(404, 'job_not_found', 'job not found')
          const message = String(b.message || '').trim().slice(0, 1000)
          if (!message) throw new HttpError(400, 'empty_message', '沟通话术不能为空')
          const r = await executor.chatPrepare({ job, message, selectors: executor.selectorsForPlatform(job.platform) })
          const shot = r.screenshotPath ? String(r.screenshotPath).split(/[\\/]/).pop() : ''
          const record = store.addInteraction({
            jobId: job.id, kind: 'message', direction: 'out', content: message,
            status: r.simulated ? 'simulated' : 'prepared',
            result: { heldBeforeSend: true, greetingFilled: Boolean(r.greetingFilled), ...(shot ? { screenshotFile: shot } : {}) },
          }, 'user')
          return { ...r, interactionId: record.id }
        },
        '/interactions': b => store.addInteraction({
          jobId: String(b.jobId || ''), kind: String(b.kind || 'note'),
          direction: String(b.direction || 'out'), content: String(b.content || ''),
          fileName: String(b.fileName || ''), status: b.status ? String(b.status) : 'done',
        }, 'user'),
        '/interactions/status': b => {
          const rec = store.markInteractionStatus(String(b.id || ''), String(b.status || 'done'))
          store.appendAudit({ event: 'interaction_status_changed', actor: 'user', jobId: rec.jobId, detail: { status: rec.status } })
          return rec
        },
        '/jobs/favorite': b => store.setFavorite(String(b.jobId || ''), Boolean(b.favorite), 'user'),
        '/jobs/track': b => {
          const j = store.setTrackStatus(String(b.jobId || ''), String(b.trackStatus ?? ''), 'user')
          return b.note !== undefined ? store.setNote(j.id, b.note, 'user') : j
        },
        '/jobs/note': b => store.setNote(String(b.jobId || ''), String(b.note || ''), 'user'),
        '/embed/score': async b => {
          const all = store.listJobs({ limit: 500 }).filter(j => j.status !== 'archived')
          const ids = Array.isArray(b.jobIds) && b.jobIds.length ? new Set(b.jobIds.map(String)) : null
          const target = (ids ? all.filter(j => ids.has(j.id)) : all).slice(0, 250)
          if (!target.length) throw new HttpError(400, 'no_jobs', '没有可计算语义匹配的非归档岗位')
          const settings = api.getAiSettings()
          const r = await api.runAi(() => api.localAi.scoreJobsSemantic(target, buildResumeText(api.getResumeProfile()), settings), '本地 Ollama 语义匹配失败')
          store.setSemanticScores(r.scores, { model: r.model })
          return { ok: true, updated: target.length, model: r.model }
        },
        '/ai/settings': b => {
          const url = new URL(String(b.ollamaUrl || DEFAULT_AI_SETTINGS.ollamaUrl))
          if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
            throw new HttpError(400, 'non_local_ai_url', '为保护简历隐私，AI 地址仅允许本机 http://127.0.0.1 或 http://localhost')
          }
          const clean = {
            ollamaUrl: url.origin,
            embedModel: String(b.embedModel || DEFAULT_AI_SETTINGS.embedModel).trim().slice(0, 60),
            chatModel: String(b.chatModel || DEFAULT_AI_SETTINGS.chatModel).trim().slice(0, 60),
          }
          store.setState('ai_settings', clean)
          store.appendAudit({ event: 'ai_settings_updated', actor: 'user', detail: { embedModel: clean.embedModel, chatModel: clean.chatModel } })
          return clean
        },
        '/ai/polish-resume': async b => {
          const job = b.jobId ? store.getJob(String(b.jobId)) : null
          const text = api.getResumeProfile()
          const resumeText = buildResumeText({ ...text, summary: text.summary || text.advantages })
          const fullText = resumeText + (text.experiencesText ? `\n经历补充：${text.experiencesText}` : '')
          const r = await api.runAi(() => api.localAi.polishResume({ job, resumeText: fullText, mode: String(b.mode || 'job') }), '简历润色失败')
          store.appendAudit({ event: 'ai_resume_polished', actor: 'user', jobId: job?.id || '', detail: { mode: String(b.mode || 'job'), model: r.model } })
          return r
        },
        '/ai/polish-message': async b => {
          const job = b.jobId ? store.getJob(String(b.jobId)) : null
          const ctxJob = b.contextJob ? { title: String(b.contextJob.title || '').slice(0, 120), company: String(b.contextJob.company || '').slice(0, 120), jdText: String(b.contextJob.jdText || '').slice(0, 1200) } : {}
          const r = await api.runAi(() => api.localAi.polishMessage({ job: job || ctxJob, draft: String(b.draft || '').slice(0, 1000) }), '话术润色失败')
          return r
        },
        '/attachments/open-folder': b => executor.openAttachmentFolder(String(b.filePath || api.getResumeProfile().attachmentPath || '')),
        '/browser/open': b => executor.openAllowedUrl(String(b.url || '')),
        '/browser/open-resume': b => executor.openResumePage({ platformKey: String(b.platformKey || '') }),
        '/city-cost': b => {
          store.setState('city_cost_overrides', b.overrides && typeof b.overrides === 'object' ? b.overrides : {})
          store.appendAudit({ event: 'city_cost_updated', actor: 'user', detail: { overrideCount: Object.keys(b.overrides || {}).length } })
          return mergeCityTable(b.overrides || {})
        },
        '/city-cost/import-csv': b => {
          const rawRows = Array.isArray(b.rows) ? b.rows.slice(0, 200) : []
          if (!rawRows.length) throw new HttpError(400, 'invalid_csv_rows', '没有可导入的城市行')
          const next = { ...(store.getState('city_cost_overrides', {}) || {}) }
          const errors = []
          let imported = 0
          rawRows.forEach((r, idx) => {
            const { row, error } = normalizeCityCostRow(r)
            if (error) { errors.push(`第 ${idx + 1} 行：${error}`); return }
            const prev = next[row.city] || {}
            next[row.city] = {
              rentYuan: row.rentYuan,
              livingYuan: row.livingYuan,
              index: row.index,
              tier: row.tier || prev.tier || '自定义',
              note: row.note || prev.note || '',
            }
            imported++
          })
          if (!imported) throw new HttpError(400, 'no_valid_rows', errors.join('；').slice(0, 300) || '无有效城市行')
          store.setState('city_cost_overrides', next)
          store.appendAudit({ event: 'city_cost_csv_imported', actor: 'user', detail: { imported, errors: errors.length } })
          return { imported, errors, table: mergeCityTable(next) }
        },
        '/rank-weights': b => {
          const w = normalizeWeights(b.weights || {})
          store.setState('rank_weights', w)
          store.appendAudit({ event: 'rank_weights_updated', actor: 'user', detail: w })
          return w
        },
        '/tasks': b => api.createUserTask({ jobId: String(b.jobId ?? ''), greeting: b.greeting }),
        '/tasks/decide': b => store.decideTask(String(b.taskId ?? ''), String(b.decision ?? ''), { actor: 'user', greeting: b.greeting }),
        '/tasks/run': b => executor.runTask(String(b.taskId ?? '')),
        '/tasks/cancel-pending': () => store.cancelPendingTasks(),
        '/control': b => executor.control(String(b.action ?? ''), { dryRun: b.dryRun }, { actor: 'user' }),
        '/selectors': b => executor.savePlatformSelectors(b.platformSelectors),
        '/jobs/archive': b => api.archiveJob(String(b.jobId ?? '')),
        '/jobs/enrich-detail': async b => api.enrichJobDetailBatch(Array.isArray(b.jobIds) ? b.jobIds : (b.jobId ? [b.jobId] : [])),
        '/recommend/search': async b => api.searchRecommend({
          seedJobIds: Array.isArray(b.seedJobIds) ? b.seedJobIds : (b.jobId ? [String(b.jobId)] : []),
          queryText: String(b.queryText ?? ''),
          personalized: b.personalized !== false,
          limit: Math.min(100, Math.max(1, Number(b.limit) || 30)),
        }),
        '/monitors': b => collector.saveMonitors(b.monitors),
        '/monitors/run': b => b.monitorId
          ? collector.runMonitor(String(b.monitorId), { force: Boolean(b.force) })
          : collector.runEnabledMonitors({ force: Boolean(b.force) }),
        '/monitors/reset-cooldown': b => collector.clearCooldown(String(b.kind ?? '')),
      }

      if (Object.prototype.hasOwnProperty.call(postRoutes, sub)) {
        if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'POST required')
        const body = await readJsonBody(req, sub === '/parse-text' ? 512000 : 524288)
        const data = await postRoutes[sub](body)
        return writeOk(res, data)
      }

      const getOnly = new Set(['/state', '/bridge-health', '/screenshot', '/ai/health', '/recommend/interest', '/inbox/status', '/inbox/packages', '/inbox/messages', '/inbox/threads', '/repo/overview', '/repo/variants', '/repo/file', '/repo/diff', '/repo/file-raw'])
      if (getOnly.has(sub)) {
        throw new HttpError(405, 'method_not_allowed', 'GET required')
      }
      throw new HttpError(404, 'not_found', 'unknown endpoint')
    } catch (err) {
      const status = err instanceof HttpError ? err.status : (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 400)
      const code = err instanceof HttpError ? err.code : (err?.status && typeof err?.code === 'string' ? err.code : (status === 409 ? 'conflict' : 'bad_request'))
      const message = String(err?.message ?? err).slice(0, 300)
      return writeError(res, status, code, message)
    }
  }
}
