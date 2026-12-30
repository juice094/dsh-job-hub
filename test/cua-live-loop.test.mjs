import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isFullTreeFallback, parseDeltaEvents, summarizeDeltaEvents } from '../lib/cua-delta.js'
import { parseUiaTreeNodes, hasDocumentAncestor } from '../lib/cua-tabs.js'
import { findSectionTrigger, pickTargetTextarea, findEditorScope, runResumeClosedLoop, findIconEditTriggerByBounds, SAVE_LABELS_BY_PLATFORM } from '../lib/cua-live-loop.js'
import { parseInboxListFromTree, parseAccountFromTree } from '../lib/cua-inbox.js'
import { createExecutor } from '../executor/runner.js'
import { createJobStore } from '../store/db.js'

test('native showDiff parser distinguishes event deltas from full-tree fallbacks', () => {
  const diff = [
    'ChildAdded [42/1] Group patterns=["Invoke"]',
    'PropertyChanged [42/2] Edit valueWritable=true "例如：个人优势描述" = "新填入的简历优势内容"',
    'TextChanged [42/2] Edit valueWritable=true "例如：个人优势描述" = "新填入的简历优势内容"',
  ].join('\n')
  assert.equal(isFullTreeFallback(diff), false)
  const events = parseDeltaEvents(diff)
  assert.equal(events.length, 3)
  assert.equal(events[0].label, '')
  assert.equal(events[1].label, '例如：个人优势描述')
  const sum = summarizeDeltaEvents(events)
  assert.equal(sum.byType.PropertyChanged, 1)
  assert.equal(sum.changedEditCount, 1)
  assert.equal(isFullTreeFallback('Diff too large. Showing the current tree instead.\n- [42/1] Window "x"'), true)
  assert.equal(isFullTreeFallback('- [42/1] Window "x"\n  - [42/2] Text "a"'), true)
})

test('section trigger, textarea picker and modal scope helpers', () => {
  const tree = [
    '- [doc] Document "简历页"',
    '  - [nav] Group helpText="个人优势" patterns=["Invoke"]', '    - [navt] Text "个人优势"',
    '  - [h1] Text "个人优势"', '  - [c1] ListItem patterns=["Invoke"]', '    - [ct] Text "已有线上优势内容"',
    '  - [h2] Text "期望职位"', '  - [c2] ListItem patterns=["Invoke"]', '    - [ct2] Text "期望职位内容"',
  ].join('\n')
  const nodes = parseUiaTreeNodes(tree)
  const doc = nodes.filter(hasDocumentAncestor)
  const trig = findSectionTrigger(doc, 'boss', 'advantages')
  assert.equal(trig.ok, true, JSON.stringify(trig))
  assert.equal(trig.id, 'c1')

  const ctrl = pickTargetTextarea([
    { id: 'vip', label: '输入道具/VIP兑换码', valueWritable: true, valueLen: 0 },
    { id: 'body', label: '例如：两年UI设计经验，熟悉iOS和Android...', valueWritable: true, valueLen: 163 },
  ])
  assert.equal(ctrl?.id, 'body')

  const modalTree = [
    '- [doc] Document "页面"', '  - [outsideBtn] Button "保存"', '  - [pageEdit] Edit valueWritable=true "其他输入" = "x"',
    '  - [modal] Group', '    - [ta] Edit valueWritable=true "例如：个人优势" = "原文"',
    '    - [cancel] Button "取消"', '    - [save] Button "完成"',
  ].join('\n')
  const mn = parseUiaTreeNodes(modalTree)
  const scope = findEditorScope(mn, 'ta')
  assert.ok(scope)
  assert.notEqual(scope.root.role, 'Document')
  assert.equal(scope.cancelNode.id, 'cancel')
  assert.equal(scope.saveNode.id, 'save')
  assert.equal(findEditorScope(mn, 'pageEdit'), null)

  // Real shapes from live 智联 (Group cancel + Button 保存并更新) and 猎聘 (Button 取消 + Button 确定).
  const zhNodes = parseUiaTreeNodes([
    '- [doc] Document "r"', '  - [box] Group', '    - [ta] Edit valueWritable=true "智联建议..." = "现有内容"',
    '    - [sv] Button patterns=["Invoke"] "保存并更新"', '    - [cx] Group patterns=["Invoke"]', '      - [cxt] Text "取消"',
  ].join('\n'))
  const zhScope = findEditorScope(zhNodes, 'ta', { preferSaveLabel: '保存并更新', allowedSaveLabels: SAVE_LABELS_BY_PLATFORM.zhilian })
  assert.ok(zhScope, '智联 Group cancel + 保存并更新 scope found')
  assert.equal(zhScope.saveNode.id, 'sv')
  assert.equal(zhScope.cancelNode.id, 'cx')

  const lpNodes = parseUiaTreeNodes([
    '- [doc] Document "r"', '  - [box] Group', '    - [ta] Edit valueWritable=true "请简要描述..." = "x"',
    '    - [cx] Button "取消"', '    - [ok] Button "确定"',
  ].join('\n'))
  const lpScope = findEditorScope(lpNodes, 'ta', { preferSaveLabel: '确定', allowedSaveLabels: SAVE_LABELS_BY_PLATFORM.liepin })
  assert.ok(lpScope && lpScope.saveNode.id === 'ok' && lpScope.cancelNode.id === 'cx')
})

test('findIconEditTriggerByBounds finds rightmost header-band icon for 51job without picking labels', () => {
  const tree = [
    '- [h1] Text "个人优势" bounds=[707,573,94,35]',
    '- [h0] Text "个人优势" bounds=[120,200,94,30]',
    '- [icon] Image patterns=["Invoke"] bounds=[1340,581,20,20]',
    '- [txt] Text "求职意向" bounds=[707,631,94,35]',
    '- [big] Group bounds=[680,560,800,60]',
  ].join('\n')
  const r = findIconEditTriggerByBounds(tree, '个人优势')
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.id, 'icon')
})

test('inbox parser with clean labels handles Boss row and never misreads HR greeting as nickname or company', () => {
  const tree = [
    '- [w] Window "BOSS直聘"', '  - [d] Document "BOSS直聘沟通"',
    '    - [u] Hyperlink "测试用户" = "https://www.zhipin.com/web/geek/recommend"',
    '    - [g] ListItem "个人中心"', '    - [li] ListItem patterns=["Invoke"]',
    '      - [t1] Text "12月21日"', '      - [t2] Text "李女士"', '      - [t3] Text "后端开发"', '      - [t4] Text "HR"',
    '      - [t5] Text "你好，我们是一家游戏公司，方便聊聊你的经历吗？"',
  ].join('\n')
  const acc = parseAccountFromTree('boss', tree)
  assert.equal(acc.status, 'online')
  assert.equal(acc.accountName, '测试用户')
  const threads = parseInboxListFromTree('boss', tree, { nowTs: Date.now() })
  assert.equal(threads.length, 1)
  assert.equal(threads[0].contactName, '李女士')
  assert.ok(threads[0].lastMessage.includes('游戏公司'))
  assert.equal(threads[0].company, '', 'sentence mentioning a company must not be classified as company name')
})

test('CUA transport handoff in executor never calls bridge or marks task succeeded', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    store.upsertJobs([{ platform: 'boss', externalId: 'cua1', title: 'Java工程师', company: '测试公司' }], {})
    const job = store.listJobs()[0]
    store.setState('dry_run_override', false)
    let bridgeCalled = 0
    const bridge = { healthCheck: async () => ({ ok: false }), command: async () => { bridgeCalled++; return {} } }
    const ex = createExecutor({ store, config: { dryRun: false, transport: 'cua', minIntervalMs: 0, jitterMs: 0 }, bridge, sleep: async () => {} })
    const { task } = store.createTask({ jobId: job.id, greeting: '您好' })
    store.decideTask(task.id, 'approve', { actor: 'user' })
    const r = await ex.runTask(task.id)
    assert.equal(r.ran, false)
    assert.equal(r.reason, 'cua_agent_required')
    assert.equal(r.task.status, 'approved')
    assert.equal(bridgeCalled, 0)
  } finally { store.close() }
})

test('runResumeClosedLoop with mock isolated window completes save & cancel loops on owned window only', async () => {
  const baseTmp = mkdtempSync(join(tmpdir(), 'jhub-cua-loop-test-'))
  const tmpDir = join(baseTmp, 'tmp'), shotDir = join(baseTmp, 'shots'), backupDir = join(baseTmp, 'backups')
  mkdirSync(tmpDir); mkdirSync(shotDir); mkdirSync(backupDir)
  const cleanDirs = () => {
    for (const dir of [tmpDir, shotDir, backupDir]) {
      for (const f of readdirSync(dir)) { try { unlinkSync(join(dir, f)) } catch {} }
      try { rmdirSync(dir) } catch {}
    }
    try { rmdirSync(baseTmp) } catch {}
  }

  const state = {
    onlineBossAdv: '聚焦 Agent 平台与运行时工程：线上原有优势内容保持不变',
    onlineZhAdv: '', bossModal: false, zhModal: false, modalVal: '', pendingUrl: '', launched: false, closedFlag: false,
  }
  const addrFor = (host) => `  - [addr] Edit "地址和搜索栏" = "https://${host}"`
  const pageTree = (platform) => {
    if (platform === 'boss') {
      const addr = addrFor('www.zhipin.com/web/geek/resume')
      if (!state.bossModal) return [
        '- [d] Document "BOSS直聘简历"', addr, '  - [u] Hyperlink "测试用户" = "https://www.zhipin.com/web/geek/recommend"',
        '  - [h] Text "个人优势"', '  - [card] ListItem patterns=["Invoke"]', `    - [ctxt] Text "${state.onlineBossAdv}"`, '  - [h2] Text "期望职位"',
      ].join('\n')
      return ['- [d] Document "BOSS直聘简历"', addr, '  - [m] Group', `    - [ta] Edit valueWritable=true "例如：个人优势示例" = "${state.modalVal}"`, '    - [cancel] Button "取消"', '    - [save] Button "完成"'].join('\n')
    }
    const addr = addrFor('i.zhaopin.com/resume')
    if (!state.zhModal) return [
      '- [d] Document "智联简历"', addr, '  - [nav] Text "个人中心"', '  - [h] Text "个人优势"',
      state.onlineZhAdv ? `  - [body] Text "${state.onlineZhAdv}"` : '  - [add] Group patterns=["Invoke"]\n    - [at] Text "添加个人优势"',
      '  - [h2] Text "求职状态"',
    ].join('\n')
    return ['- [d] Document "智联简历"', addr, '  - [m] Group', `    - [ta] Edit valueWritable=true "请输入个人优势" = "${state.modalVal}"`, '    - [cancel] Button "取消"', '    - [save] Button "保存"'].join('\n')
  }

  let activePlatform = 'boss'
  const chromeClose = '  - [view_7_x] Button "关闭" automationId="view_7"'
  const isoWin = {
    windowId: 'ISO-TEST-WIN',
    getAccessibilityTree: async ({ showDiff } = {}) => {
      if (showDiff) return 'PropertyChanged [ta] Edit valueWritable=true "delta"'
      return `- [win] Window "隔离窗口"\n${chromeClose}\n${pageTree(activePlatform)}`
    },
    setValue: async (id, val) => { if (id === 'addr') state.pendingUrl = val; else if (id === 'ta') state.modalVal = val },
    pressKey: async (key) => { if (key === 'Enter' && state.pendingUrl) { activePlatform = state.pendingUrl.includes('zhaopin.com') ? 'zhilian' : 'boss'; state.pendingUrl = '' } },
    invoke: async (id) => {
      if (id === 'view_7_x') { state.closedFlag = true; return }
      if (id === 'card') { state.bossModal = true; state.modalVal = state.onlineBossAdv }
      else if (id === 'add') { state.zhModal = true; state.modalVal = state.onlineZhAdv }
      else if (id === 'cancel') { state.bossModal = false; state.zhModal = false }
      else if (id === 'save') {
        if (state.bossModal) { state.onlineBossAdv = state.modalVal; state.bossModal = false }
        if (state.zhModal) { state.onlineZhAdv = state.modalVal; state.zhModal = false }
      }
    },
    getScreenshot: async () => ({}),
  }
  const fakeCua = {
    listApps: async () => [{ id: 'MSEdge', displayName: 'Microsoft Edge', isRunning: true }],
    getApp: async () => ({
      getWindows: async () => {
        if (!state.launched || state.closedFlag) return [{ windowId: 'USER-MAIN-WIN' }]
        return [{ windowId: 'USER-MAIN-WIN' }, { windowId: 'ISO-TEST-WIN' }]
      },
      getWindow: async (id) => { if (id !== 'ISO-TEST-WIN') throw new Error('forbidden user window'); return isoWin },
      launch: async () => { state.launched = true; state.closedFlag = false },
    }),
  }

  const zhText = '具备 Agent 运行时与 Spring AI 2.0 落地经验，专注 RAG 混合检索与工具调用工程化。'
  try {
    const r = await runResumeClosedLoop(fakeCua, {
      platforms: ['boss', 'zhilian'], fieldKey: 'advantages', intervalMs: 0, waitMs: 20,
      tmpDir, screenshotDir: shotDir, backupDir,
      fieldsByPlatform: { boss: { advantages: '新 Boss 文案（测试不应覆盖线上）' }, zhilian: { advantages: zhText } },
    })
    assert.equal(r.ok, true, JSON.stringify(r))
    const bossRes = r.results.find(x => x.platform === 'boss')
    const zhRes = r.results.find(x => x.platform === 'zhilian')
    assert.equal(bossRes.status, 'verified_fill_then_cancel', JSON.stringify(bossRes))
    assert.equal(state.onlineBossAdv, '聚焦 Agent 平台与运行时工程：线上原有优势内容保持不变')
    assert.equal(zhRes.status, 'saved_verified', JSON.stringify(zhRes))
    assert.equal(state.onlineZhAdv, zhText)
    assert.equal(state.closedFlag, true)
    assert.ok(existsSync(r.filePath))
  } finally {
    cleanDirs()
  }
})
