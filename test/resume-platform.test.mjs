import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { parseResumeDocument, buildResumeProfileFromParsed, parseProfileFacts } from '../lib/resume-parse.js'
import {
  buildPlatformTemplate, validatePlatformTemplate, renderPlatformTemplateMarkdown,
  parsePlatformTemplateMarkdown, isPlatformTemplateMarkdown,
} from '../lib/platform-templates.js'
import { createResumeRepo } from '../lib/resume-repo.js'
import { createJobStore } from '../store/db.js'

const SAMPLE_RESUME = `---
title: "测试用户 — Java + AI 应用开发工程师（2099 届本科）"
source: "测试样张"
updated: 2026-12-28
---

# 测试用户

- **求职意向**：Java + AI 应用开发工程师（2099 届本科）
- **求职状态**：在校-月内到岗 ｜ 可实习 3–6 个月
- **一句话定位**：示例摘要（合成测试数据）。

## 个人优势

示例个人优势：具备 Java 后端与 AI 应用开发基础，能够完成接口设计与业务实现。

## 专业技能

1. 熟练使用 Java 进行后端开发，具备集合、并发、IO 与 JVM 基础。
2. 熟练使用 Spring Boot 与 MyBatis-Plus 完成接口设计与业务实现。
3. 熟练使用 MySQL 进行数据建模与事务治理。
4. 熟悉 Redis、Docker 与 Docker Compose 容器化部署。

## 项目经历

### 示例测评系统｜个人全栈项目｜2026.09–2026.12

\`Java 17 · Spring Boot 4 · Spring AI 2.0 · MySQL\`

- 示例项目成果：构建本地检索服务，覆盖 3 个引用约束。
- 示例项目结果：完成 12 项自动化测试。

### 示例协作平台｜核心开发｜2026.11

\`Java · Flowable · MySQL · Redis\`

- 示例项目成果：接入工作流并处理状态一致性。
`

function makeTmpWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'jhub-repo-test-'))
  const resumeDir = join(root, 'resume')
  const createdFiles = []
  const createdDirs = [resumeDir, join(resumeDir, 'handwritten'), join(resumeDir, 'previews'), join(resumeDir, 'agent'), join(resumeDir, 'agent', 'drafts'), join(resumeDir, 'data')]
  const writeRel = (rel, content) => {
    const full = join(resumeDir, ...rel.split('/'))
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
    createdFiles.push(full)
    return full
  }
  const cleanup = () => {
    for (const f of createdFiles) { try { if (existsSync(f)) unlinkSync(f) } catch {} }
    for (const d of createdDirs.slice().sort((a, b) => b.length - a.length)) { try { if (existsSync(d)) rmdirSync(d) } catch {} }
    try { if (existsSync(root)) rmdirSync(root) } catch {}
  }
  return { root, resumeDir, writeRel, cleanup }
}

test('resume markdown parser extracts verified role, skills, projects and builds profile', () => {
  const doc = parseResumeDocument(SAMPLE_RESUME, { variant: 'java' })
  assert.equal(doc.expectRole, 'Java + AI 应用开发工程师')
  assert.ok(doc.skills.includes('Java') && doc.skills.includes('Spring Boot') && doc.skills.includes('MySQL') && doc.skills.includes('Redis'))
  assert.ok(doc.skillsDetail.includes('1. 熟练使用 Java'))
  assert.equal(doc.projects.length, 2)
  assert.equal(doc.projects[1].name, '示例协作平台')
  assert.equal(doc.projects[1].role, '核心开发')
  assert.ok(doc.projects[0].tech.includes('MySQL'))
  assert.ok(doc.projects[0].achievements.length > 0)

  const built = buildResumeProfileFromParsed(doc, { pdfPath: '/tmp/fake.pdf' })
  assert.equal(built.variant, 'java')
  assert.equal(built.expectRole, 'Java + AI 应用开发工程师')
  assert.ok(built.experiencesText.includes('示例测评系统'))
  assert.equal(built.attachmentPath, '/tmp/fake.pdf')
})

test('platform template generation, char limit validation and lossless Markdown round-trip', () => {
  const doc = parseResumeDocument(SAMPLE_RESUME, { variant: 'java' })
  const tpl = buildPlatformTemplate('boss', doc, { profile: { cities: ['上海'] } })
  assert.equal(tpl.platform, 'boss')
  assert.equal(tpl.projects.length, 3) // padded to platform projectCount
  assert.ok(tpl.fields.advantages.length <= 1000)
  assert.equal(tpl.fields.expectRole, 'Java + AI 应用开发工程师')
  assert.equal(tpl.fields.expectCity, '上海')
  const valid = validatePlatformTemplate('boss', tpl)
  assert.equal(valid.ok, true)

  tpl.fields.advantages = '第一行：Java 后端与 RAG 经验。\n第二行：本人复核草稿，不含占位。'
  tpl.projects[0].description = '技术栈：Java · Spring AI\n1. 自定义逐行项目描述。\n2. 第二行保留换行。'
  tpl.projects[0].achievement = '自定义业绩数字仅来自已核验事实'
  const md = renderPlatformTemplateMarkdown('boss', tpl)
  assert.ok(isPlatformTemplateMarkdown(md))
  const parsed = parsePlatformTemplateMarkdown(md)
  assert.equal(parsed.platform, 'boss')
  assert.equal(parsed.variant, 'java')
  assert.equal(parsed.fields.advantages, tpl.fields.advantages)
  assert.equal(parsed.projects[0].description, tpl.projects[0].description)
  assert.equal(parsed.projects[0].achievement, tpl.projects[0].achievement)
})

test('resume repo blocks private paths, keeps handwritten read-only, enforces sha256 CAS and serves variants/PDF', () => {
  const ws = makeTmpWorkspace()
  const extraDirs = [join(ws.resumeDir, 'handwritten'), join(ws.resumeDir, 'previews')]
  void extraDirs
  try {
    const longText = SAMPLE_RESUME + '\n' + '补充事实。'.repeat(400)
    ws.writeRel('handwritten/resume-agent-v04.md', longText.replace('**求职意向**：Java + AI 应用开发工程师', '**求职意向**：Agent 平台开发工程师').replace('2026-12-28', '2026-12-29'))
    ws.writeRel('handwritten/profile.md', '| 事实 | 值 |\n|---|---|\n| 姓名 | 测试 |\n')
    ws.writeRel('previews/resume-agent-v04.pdf', '%PDF-1.4\n% test bytes\n')
    ws.writeRel('data/secret.md', 'private ledger must never be listed')
    ws.writeRel('YINYANG-INTERNAL.md', 'internal')
    ws.writeRel('.hidden.md', 'hidden')
    ws.writeRel('agent/drafts/platform-boss.md', 'initial draft\n')

    const gitRunner = (args) => {
      const cmd = args[0]
      if (cmd === 'status') return ' M resume/handwritten/resume-agent-v04.md\n?? resume/agent/drafts/extra.md\n D resume/agent/drafts/removed-v7.md\n'
      if (cmd === 'rev-parse' && args.includes('--show-toplevel')) return `${ws.root}\n`
      if (cmd === 'rev-parse' && args.includes('--abbrev-ref')) return 'main\n'
      if (cmd === 'rev-parse') return 'abc1234\n'
      if (cmd === 'config') return 'git@github.com:juice094/juice094.git\n'
      if (cmd === 'log') return 'abc1234\x1f2026-12-28 10:00\x1fzhou\x1fdocs: update resume\n'
      if (cmd === 'diff') return '--- a/x\n+++ b/x\n-old\n+new\n'
      return ''
    }
    const repo = createResumeRepo({ resumeRoot: ws.resumeDir, gitRunner })

    assert.throws(() => repo.readFile('../AGENTS.md'))
    assert.throws(() => repo.readFile('data/secret.md'))
    assert.throws(() => repo.readFile('YINYANG-INTERNAL.md'))
    assert.throws(() => repo.readFile('.hidden.md'))
    assert.throws(() => repo.readFile('C:/Windows/win.ini'))

    const ov = repo.getOverview()
    assert.equal(ov.available, true)
    assert.ok(ov.files.some(f => f.path === 'handwritten/resume-agent-v04.md' && f.gitStatus === 'M'))
    assert.ok(!ov.files.some(f => f.path.includes('secret') || f.path.startsWith('.') || f.path.includes('YINYANG')))
    assert.ok(ov.changes.some(c => c.path === 'agent/drafts/removed-v7.md' && c.exists === false && c.status === 'D'))
    assert.equal(ov.remoteUrl, 'https://github.com/juice094/juice094')
    assert.equal(ov.branch, 'main')
    assert.equal(ov.commits[0].subject, 'docs: update resume')

    // Draft write allowed only in drafts/platforms, with optimistic concurrency.
    const target = repo.readFile('agent/drafts/platform-boss.md')
    assert.equal(target.editable, true)
    const saved = repo.saveFile({ path: 'agent/drafts/platform-boss.md', content: 'updated draft\n', expectedSha256: target.sha256 })
    assert.notEqual(saved.sha256, target.sha256)
    assert.throws(() => repo.saveFile({ path: 'agent/drafts/platform-boss.md', content: 'stale writer', expectedSha256: target.sha256 }), err => err.status === 409)
    assert.throws(() => repo.saveFile({ path: 'handwritten/resume-agent-v04.md', content: 'overwrite truth' }), err => err.status === 403)
    assert.throws(() => repo.saveFile({ path: 'data/leak.md', content: 'x' }), err => err.status === 403)

    assert.throws(() => repo.readFile('agent/drafts/removed-v7.md'))
    assert.ok(repo.getFileDiff('agent/drafts/removed-v7.md').diff.includes('+new'))

    const bin = repo.readBinary('previews/resume-agent-v04.pdf')
    assert.equal(bin.mime, 'application/pdf')

    const variants = repo.getVariants()
    assert.equal(variants.defaultVariant, 'agent')
    assert.equal(variants.variants.agent.pdfExists, true)
    assert.equal(variants.variants.agent.expectRole, 'Agent 平台开发工程师')
    assert.ok(parseProfileFacts('| 事实 | 值 |\n|---|---|\n| 姓名 | 张三 |').姓名 === '张三')

    // Integration with store setState long body handling.
    const store = createJobStore({ dbPath: ':memory:' })
    try {
      store.setState('resume_profile', { experiencesText: '经'.repeat(1600), skills: ['Java'] })
      assert.equal(store.getState('resume_profile').experiencesText.length, 1600)
    } finally { store.close() }
  } finally {
    ws.cleanup()
  }
})
