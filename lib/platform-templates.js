// Platform online-resume field templates: metadata, generation from verified handwritten resume,
// length checks, and lossless Markdown snapshot export/import for resume/agent/drafts/platform-*.md.

import { fitTextToLimit } from './text-limit.js'

const COMMON_LABELS = {
  advantages: ['个人优势', '自我评价', '优势亮点', '个人简介', '自我描述'],
  expectRole: ['期望职位', '期望岗位', '求职意向', '职位名称'],
  jobType: ['求职类型', '工作类型', '职位类型'],
  expectSalary: ['薪资要求', '期望薪资', '期望月薪', '薪酬要求'],
  expectCity: ['工作城市', '期望城市', '意向城市'],
  industry: ['期望行业', '意向行业', '所属行业'],
  skillsText: ['专业技能', '技能标签', '技能特长', '技能经验'],
}

function fld(key, label, maxChars, extra = {}) {
  return { key, label, maxChars, multiline: false, labels: [...(COMMON_LABELS[key] || [label]), label], ...extra }
}

export const PLATFORM_TEMPLATE_META = [
  {
    key: 'boss',
    label: 'Boss直聘',
    shortLabel: 'BOSS',
    domain: 'zhipin.com',
    resumeUrl: 'https://www.zhipin.com/web/geek/resume',
    exportSlug: 'boss',
    projectDescMax: 3000,
    projectAchievementMax: 1000,
    projectCount: 3,
    fields: [
      fld('advantages', '个人优势', 1000, { multiline: true, hint: 'Boss 个人优势上限 1000 字，建议精炼突出 2-3 个最匹配事实' }),
      fld('expectRole', '期望职位', 40, { hint: '建议岗位名，如 Agent 应用开发工程师 / Java 后端开发' }),
      fld('jobType', '求职类型', 20, { options: ['实习', '全职'] }),
      fld('expectSalary', '薪资要求', 30, { placeholder: '如 20-35K（请核对本人预期后填写）' }),
      fld('expectCity', '工作城市', 40, { placeholder: '如 北京 / 上海、杭州' }),
      fld('industry', '期望行业', 80),
      fld('skillsText', '专业技能', 2000, { multiline: true, hint: '逐行排列已核验技能项；填入时若页面为标签控件请复制手动添加' }),
    ],
  },
  {
    key: 'job51',
    label: '前程无忧 51job',
    shortLabel: '51job',
    domain: '51job.com',
    resumeUrl: 'https://we.51job.com/pc/search',
    exportSlug: '51job',
    projectDescMax: 2000,
    projectAchievementMax: 1000,
    projectCount: 3,
    fields: [
      fld('advantages', '自我评价', 2000, { multiline: true }),
      fld('expectRole', '期望职位', 50),
      fld('jobType', '工作类型', 20, { options: ['实习', '全职'] }),
      fld('expectSalary', '期望月薪', 30, { placeholder: '如 10000-18000（请核对本人预期）' }),
      fld('expectCity', '期望城市', 60),
      fld('industry', '期望行业', 80),
      fld('skillsText', '技能经验 / 技能特长', 1500, { multiline: true }),
    ],
  },
  {
    key: 'zhilian',
    label: '智联招聘',
    shortLabel: '智联',
    domain: 'zhaopin.com',
    resumeUrl: 'https://www.zhaopin.com/',
    exportSlug: 'zhilian',
    projectDescMax: 2000,
    projectAchievementMax: 1000,
    projectCount: 3,
    fields: [
      fld('advantages', '自我评价', 2000, { multiline: true }),
      fld('expectRole', '期望职位', 50),
      fld('expectSalary', '期望薪资', 30, { placeholder: '请核对本人预期' }),
      fld('expectCity', '期望城市', 40),
      fld('industry', '期望行业', 80),
      fld('skillsText', '技能特长', 1500, { multiline: true }),
    ],
  },
  {
    key: 'liepin',
    label: '猎聘',
    shortLabel: '猎聘',
    domain: 'liepin.com',
    resumeUrl: 'https://www.liepin.com/',
    exportSlug: 'liepin',
    projectDescMax: 3000,
    projectAchievementMax: 1000,
    projectCount: 3,
    fields: [
      fld('advantages', '个人优势', 2000, { multiline: true }),
      fld('expectRole', '期望职位', 50),
      fld('expectSalary', '期望薪资', 30, { placeholder: '请核对本人预期' }),
      fld('expectCity', '期望城市', 40),
      fld('industry', '期望行业', 80),
      fld('skillsText', '技能标签', 1500, { multiline: true }),
    ],
  },
]

export function getTemplateMeta(platformKey) {
  return PLATFORM_TEMPLATE_META.find(m => m.key === String(platformKey || '')) || PLATFORM_TEMPLATE_META[0]
}

export function listTemplateMetas() {
  return PLATFORM_TEMPLATE_META.map(m => ({ ...m, fields: m.fields.map(f => ({ ...f })) }))
}

export function exportDraftRelPath(platformKey) {
  const meta = getTemplateMeta(platformKey)
  return `agent/drafts/platform-${meta.exportSlug}.md`
}

function cleanStr(v, max = 6000) {
  return String(v ?? '').replace(/\r\n?/g, '\n').slice(0, max)
}

export function buildProjectFromRepoProject(p, meta = PLATFORM_TEMPLATE_META[0]) {
  const bullets = Array.isArray(p?.bullets) ? p.bullets : []
  const achievements = Array.isArray(p?.achievements) ? p.achievements : bullets.filter(b => /\d+/.test(b) && /(测试|通过|验证|减少|无重复|压缩)/.test(b))
  return {
    name: cleanStr(p?.name, 80),
    role: cleanStr(p?.role, 80),
    period: cleanStr(p?.period, 40),
    link: cleanStr(p?.link, 200),
    description: fitTextToLimit(cleanStr(p?.description || bullets.join('\n'), 10000), meta.projectDescMax),
    achievement: fitTextToLimit(achievements.slice(0, 1).join('\n'), meta.projectAchievementMax),
  }
}

export function buildPlatformTemplate(platformKey, variantData = {}, { profile = {}, existing = null } = {}) {
  const meta = getTemplateMeta(platformKey)
  const oldFields = existing?.fields && typeof existing.fields === 'object' ? existing.fields : {}
  const availability = String(variantData.availability || '').replace(/\s*｜\s*/g, '，')
  const posLine = variantData.expectRole ? variantData.expectRole : ''
  const advRaw = [
    String(variantData.advantages || '').trim(),
    [posLine, availability].filter(Boolean).join('，'),
  ].filter(Boolean).join('\n\n')
  const defaults = {
    advantages: fitTextToLimit(advRaw || profile.selfIntro || '', meta.fields.find(f => f.key === 'advantages')?.maxChars || 1000),
    expectRole: cleanStr(variantData.expectRole || '', 50),
    jobType: oldFields.jobType || '实习',
    expectSalary: oldFields.expectSalary || '',
    expectCity: oldFields.expectCity || (profile.cities || []).join('、') || '',
    industry: oldFields.industry || '人工智能 / 计算机软件 / 互联网',
    skillsText: cleanStr(variantData.skillsDetail || (variantData.skills || []).join('、'), 3000),
  }
  const fields = {}
  for (const f of meta.fields) fields[f.key] = defaults[f.key] ?? ''
  const projects = (Array.isArray(variantData.projects) ? variantData.projects : [])
    .slice(0, meta.projectCount)
    .map(p => buildProjectFromRepoProject(p, meta))
  while (projects.length < meta.projectCount) {
    projects.push({ name: '', role: '', period: '', link: '', description: '', achievement: '' })
  }
  return {
    platform: meta.key,
    variant: variantData.variant || 'agent',
    updatedAt: Date.now(),
    note: existing?.note || '',
    fields,
    projects,
  }
}

export function normalizeTemplateInput(platformKey, input = {}) {
  const meta = getTemplateMeta(platformKey)
  const fields = {}
  for (const f of meta.fields) fields[f.key] = cleanStr(input?.fields?.[f.key], Math.max(6000, f.maxChars + 500))
  const projects = (Array.isArray(input?.projects) ? input.projects : []).slice(0, 10).map(p => ({
    name: cleanStr(p?.name, 80),
    role: cleanStr(p?.role, 80),
    period: cleanStr(p?.period, 40),
    link: cleanStr(p?.link, 200),
    description: cleanStr(p?.description, 8000),
    achievement: cleanStr(p?.achievement, 3000),
  }))
  return {
    platform: meta.key,
    variant: input?.variant === 'java' ? 'java' : 'agent',
    updatedAt: Number(input?.updatedAt) > 0 ? Number(input.updatedAt) : Date.now(),
    note: cleanStr(input?.note, 500),
    fields,
    projects,
  }
}

export function validatePlatformTemplate(platformKey, template) {
  const meta = getTemplateMeta(platformKey)
  const fieldStats = {}
  const issues = []
  for (const f of meta.fields) {
    const value = String(template?.fields?.[f.key] ?? '')
    const ok = value.length <= f.maxChars
    fieldStats[f.key] = { length: value.length, maxChars: f.maxChars, ok }
    if (!ok) issues.push({ kind: 'field', key: f.key, label: f.label, length: value.length, maxChars: f.maxChars })
  }
  const projects = Array.isArray(template?.projects) ? template.projects : []
  projects.forEach((p, idx) => {
    if (!p.name && !p.description) return
    const dl = String(p.description || '').length
    const al = String(p.achievement || '').length
    if (dl > meta.projectDescMax) issues.push({ kind: 'project', index: idx, key: 'description', label: `项目 ${idx + 1} 描述`, length: dl, maxChars: meta.projectDescMax })
    if (al > meta.projectAchievementMax) issues.push({ kind: 'project', index: idx, key: 'achievement', label: `项目 ${idx + 1} 业绩`, length: al, maxChars: meta.projectAchievementMax })
  })
  return { ok: issues.length === 0, fieldStats, issues, projectDescMax: meta.projectDescMax, projectAchievementMax: meta.projectAchievementMax }
}

export function templateSyncFields(platformKey, template) {
  const meta = getTemplateMeta(platformKey)
  return meta.fields.map(f => ({
    field: f.key,
    label: f.label,
    labels: f.labels,
    value: String(template?.fields?.[f.key] ?? ''),
    charCount: String(template?.fields?.[f.key] ?? '').length,
    maxChars: f.maxChars,
    multiline: Boolean(f.multiline),
  }))
}

function todayIso() {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export function renderPlatformTemplateMarkdown(platformKey, template) {
  const meta = getTemplateMeta(platformKey)
  const norm = normalizeTemplateInput(meta.key, template)
  const variantLabel = norm.variant === 'java' ? 'Java 保底版' : 'Agent 主投版'
  const lines = [
    '---',
    `title: "${meta.label}在线简历逐栏稿（${variantLabel}）"`,
    `type: resume-platform-template`,
    `platform: ${meta.key}`,
    `variant: ${norm.variant}`,
    `updated: ${todayIso()}`,
    'status: draft',
    '---',
    '',
    `> 由求职聚合助手从 resume/handwritten/ 定稿真源生成/同步（${variantLabel}），存放于 agent/drafts/ 候选草稿区。`,
    '> 线上填写、保存与投递前须本人逐栏终审；字数上限以平台当前页面提示为准，此处标注仅作参考。',
    '',
    '## 基本与优势字段',
    '',
  ]
  for (const f of meta.fields) {
    const v = norm.fields[f.key] || ''
    lines.push(`### ${f.label}（当前 ${v.length} 字 / 参考上限 ${f.maxChars}）`)
    lines.push(`<!-- jhub:field ${f.key} -->`)
    lines.push(v)
    lines.push('<!-- jhub:end -->')
    lines.push('')
  }
  lines.push('## 项目经历', '')
  norm.projects.forEach((p, idx) => {
    lines.push(`### 项目 ${idx + 1} · ${p.name || '（未命名）'}`)
    lines.push(`<!-- jhub:project ${idx} -->`)
    const subs = [
      ['name', '项目名称', p.name],
      ['role', '项目角色', p.role],
      ['period', '起止时间', p.period],
      ['link', '项目链接', p.link],
      ['description', `项目描述（${p.description.length} 字 / 参考上限 ${meta.projectDescMax}）`, p.description],
      ['achievement', `项目业绩（${p.achievement.length} 字 / 参考上限 ${meta.projectAchievementMax}）`, p.achievement],
    ]
    for (const [k, label, val] of subs) {
      lines.push(`#### ${label}`)
      lines.push(`<!-- jhub:pfield ${k} -->`)
      lines.push(val)
      lines.push('<!-- jhub:end -->')
      lines.push('')
    }
  })
  return lines.join('\n')
}

export function isPlatformTemplateMarkdown(text) {
  const s = String(text || '')
  return /<!--\s*jhub:field\s+advantages\s*-->/.test(s) && /^platform:\s*\w+/m.test(s)
}

export function parsePlatformTemplateMarkdown(text, fallbackPlatform = 'boss') {
  const raw = String(text || '')
  const pm = raw.match(/^platform:\s*([a-z0-9]+)\s*$/m)
  const platformKey = getTemplateMeta(pm ? pm[1] : fallbackPlatform).key
  const vm = raw.match(/^variant:\s*(java|agent)\s*$/m)
  const fields = {}
  const re = /<!--\s*jhub:(field|pfield)\s+([a-zA-Z]+)\s*-->([\s\S]*?)<!--\s*jhub:end\s*-->/g
  const all = []
  let m
  while ((m = re.exec(raw)) !== null) all.push({ kind: m[1], key: m[2], body: m[3].replace(/^\r?\n/, '').replace(/\s+$/, ''), index: m.index, end: re.lastIndex })

  // First pass: collect pfield groups by their enclosing project block.
  for (const item of all) {
    if (item.kind === 'field') fields[item.key] = item.body
  }
  const projectMarkers = [...raw.matchAll(/<!--\s*jhub:project\s+(\d+)\s*-->/g)]
  const projects = projectMarkers.map((pmk, idx) => {
    const start = pmk.index
    const end = idx + 1 < projectMarkers.length ? projectMarkers[idx + 1].index : raw.length
    const p = { name: '', role: '', period: '', link: '', description: '', achievement: '' }
    for (const item of all) {
      if (item.kind === 'pfield' && item.index > start && item.index < end) {
        if (Object.prototype.hasOwnProperty.call(p, item.key)) p[item.key] = item.body
      }
    }
    return p
  })
  return normalizeTemplateInput(platformKey, { variant: vm ? vm[1] : 'agent', fields, projects })
}
