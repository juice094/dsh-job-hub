import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, unlinkSync, rmdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { Readable } from 'node:stream'
import { createJobStore } from '../store/db.js'
import { createCollector } from '../collector/run.js'
import { createHubApi, createHttpHandler } from '../lib/api.js'

function mockRes() {
  return {
    statusCode: 0, headers: {}, body: Buffer.alloc(0),
    writeHead(c, h = {}) { this.statusCode = c; this.headers = h },
    end(b) { this.body = b ? Buffer.from(b) : Buffer.alloc(0) },
    json() { return JSON.parse(this.body.toString('utf8')) },
  }
}

function mockReq(method, url, bodyObj) {
  const body = bodyObj === undefined ? '' : JSON.stringify(bodyObj)
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.method = method
  req.url = url
  return req
}

const AGENT_MD = `---
title: "测试用户 — Agent 平台开发工程师"
updated: 2026-12-28
---
# 测试用户
- **求职意向**：Agent 平台开发工程师（2099 届本科）
- **求职状态**：月内到岗
## 个人优势
具备 Agent 运行时与插件化扩展经验，熟悉 Cordis 与 MCP。
## 专业技能
1. 熟悉 Node.js、TypeScript 与 MCP 工具开发。
2. 熟悉 Java、Spring Boot 与 MySQL。
## 项目经历
### 示例插件项目｜独立开发｜2026.01–2026.06
\`Node.js · Cordis · SQLite\`
- 实现插件热重载与生命周期清理。
`

test('new HTTP routes: accounts, inbox packages auto-import, resume repo sync/draft and platform templates', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'jhub-api-test-'))
  const resumeDir = join(base, 'resume')
  const tmpDir = join(base, 'tmp')
  mkdirSync(join(resumeDir, 'handwritten'), { recursive: true })
  mkdirSync(join(resumeDir, 'agent', 'drafts'), { recursive: true })
  mkdirSync(join(resumeDir, 'previews'), { recursive: true })
  mkdirSync(tmpDir, { recursive: true })

  const files = []
  const writeFile = (dir, name, content) => {
    const full = join(dir, name)
    writeFileSync(full, content)
    files.push(full)
    return full
  }
  writeFile(join(resumeDir, 'handwritten'), 'resume-agent-v04.md', AGENT_MD)
  writeFile(join(resumeDir, 'previews'), 'resume-agent-v04.pdf', '%PDF-1.4\n')

  t.after(() => {
    const extra = ['platform-boss.md', 'note.md'].map(n => join(resumeDir, 'agent', 'drafts', n))
    for (const f of [...files, ...extra]) { try { if (existsSync(f)) unlinkSync(f) } catch {} }
    for (const d of [join(resumeDir, 'handwritten'), join(resumeDir, 'previews'), join(resumeDir, 'agent', 'drafts'), join(resumeDir, 'agent'), resumeDir, tmpDir, base]) {
      try { if (existsSync(d)) rmdirSync(d) } catch {}
    }
  })

  const store = createJobStore({ dbPath: ':memory:' })
  const collector = createCollector({ store, fetchImpl: async () => { throw new Error('no net') } })
  const executor = {
    getStatus: () => ({ dryRun: true }),
    resumeFill: async ({ fields }) => ({ ok: true, simulated: true, fields: (fields || []).map(f => ({ field: f.field, status: 'skipped', reason: 'dry run' })) }),
    openAllowedUrl: async url => ({ ok: true, url }),
    openResumePage: () => ({ ok: true }),
    healthCheck: async () => ({ ok: false }),
  }
  let clock = Date.now()
  const api = createHubApi({ store, collector, executor, resumeRepoRoot: resumeDir, tmpDir, now: () => clock })
  const handler = createHttpHandler({ api, store, collector, executor, connection: { requestRejection: () => undefined } })
  const call = async (m, p, body) => {
    const res = mockRes()
    await handler(mockReq(m, `/api/dsh-job-hub${p}`, body), res)
    return { status: res.statusCode, body: res.headers['content-type']?.includes('json') ? res.json() : res.body }
  }

  try {
    // 1. Auto-link seeded resume profile from repo on first API init.
    let st = (await call('GET', '/state')).body.data
    assert.equal(st.resumeProfile.variant, 'agent')
    assert.equal(st.accounts.length, 4)
    assert.ok(st.platformTemplates.boss.fields.advantages.length > 0)
    assert.ok(st.resumeVariants.items.some(i => i.key === 'agent'))

    // 2. Account CRUD & domain guard over HTTP.
    const badAcc = await call('POST', '/accounts/save', { account: { platform: 'boss', messageUrl: 'https://phish.invalid/chat' } })
    assert.equal(badAcc.status, 400)
    const okAcc = await call('POST', '/accounts/save', { account: { platform: 'boss', label: 'BOSS 主号（实习）' } })
    assert.equal(okAcc.status, 200)
    assert.equal(okAcc.body.data.label, 'BOSS 主号（实习）')

    // 3. Inbox package manual + automatic import (with injected clock for throttle).
    const pkg1 = writeFile(tmpDir, 'job-hub-inbox-inbox-1700000000001.json', JSON.stringify({
      kind: 'job-hub-inbox', accounts: [{ platform: 'boss', status: 'online', unreadCount: 2 }],
      threads: [{ platform: 'boss', contactName: '赵HR', company: '星河科技', jobTitle: 'Agent开发工程师', lastMessage: '请问在考虑新机会吗', unreadCount: 2 }],
    }))
    utimesSync(pkg1, new Date(), new Date(Date.now() - 60000))
    clock += 10000
    st = (await call('GET', '/state')).body.data
    assert.equal(st.inboxSummary.totalThreads, 1, 'new CUA package auto-imported into state')
    assert.equal(st.accounts.find(a => a.platform === 'boss').status, 'online')

    const threadId = st.inboxThreads[0].id
    const msgsRes = await call('GET', `/inbox/messages?threadId=${encodeURIComponent(threadId)}`)
    assert.equal(msgsRes.status, 200)
    assert.ok(msgsRes.body.data.messages.length >= 1)
    assert.equal((await call('POST', '/inbox/messages', {})).status, 405)

    // 4. Manual link + message add routes.
    assert.equal((await call('POST', '/inbox/link-job', { threadId, jobId: 'nonexistent-job' })).status, 400)
    assert.equal((await call('POST', '/inbox/messages/add', { threadId, direction: 'in', content: '下周一方便面试' })).status, 200)

    // 5. Template build, save, export to repo drafts and import back; handwritten stays protected.
    const build = await call('POST', '/templates/build', { platformKey: 'boss', variant: 'agent' })
    assert.equal(build.status, 200)
    assert.equal(build.body.data.template.variant, 'agent')
    const saveExp = await call('POST', '/templates/save', { platformKey: 'boss', template: build.body.data.template, exportMarkdown: true })
    assert.equal(saveExp.status, 200)
    assert.equal(saveExp.body.data.exportedPath, 'agent/drafts/platform-boss.md')
    assert.ok(existsSync(join(resumeDir, 'agent', 'drafts', 'platform-boss.md')))

    const repoOv = await call('GET', '/repo/overview')
    assert.equal(repoOv.status, 200)
    assert.ok(repoOv.body.data.files.some(f => f.path === 'agent/drafts/platform-boss.md'))
    assert.ok(repoOv.body.data.files.every(f => f.editable === (f.path.startsWith('agent/drafts/'))))

    const fileRes = await call('GET', '/repo/file?path=' + encodeURIComponent('agent/drafts/platform-boss.md'))
    assert.equal(fileRes.status, 200)
    assert.equal(fileRes.body.data.templateExport, true)
    assert.equal(fileRes.body.data.sha256.length, 64)

    const saveDraft = await call('POST', '/repo/save', { path: 'agent/drafts/note.md', content: '# 新草稿\n', expectedSha256: '' })
    assert.equal(saveDraft.status, 200)
    const protectDraft = await call('POST', '/repo/save', { path: 'handwritten/resume-agent-v04.md', content: 'bad' })
    assert.equal(protectDraft.status, 403)
    assert.equal((await call('GET', '/repo/file-raw?path=' + encodeURIComponent('previews/resume-agent-v04.pdf'))).status, 200)
    assert.equal((await call('GET', '/repo/file-raw?path=' + encodeURIComponent('../outside'))).status, 403)
  } finally {
    store.close()
  }
})
