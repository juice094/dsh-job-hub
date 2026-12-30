// Isolated-window CUA closed-loop runner for job-hub (accounts + inbox sync, and online resume section fill).
// Context boundary: raw accessibility trees NEVER leave CUA; callers receive only compact counts/booleans/paths.
// Browser boundary: opens its own separate Edge window via app.launch(), uses ONLY that window handle,
//   verifies official domain before every read/write, and closes ONLY its own window at the end.

const DEP_REV = `live-${Date.now()}`
let depsPromise = null
function loadDeps() {
  if (!depsPromise) {
    depsPromise = Promise.all([
      import(`./cua-tabs.js?dep=${DEP_REV}`),
      import(`./cua-inbox.js?dep=${DEP_REV}`),
      import(`./cua-delta.js?dep=${DEP_REV}`),
    ]).then(([tabs, inbox, delta]) => ({ tabs, inbox, delta }))
  }
  return depsPromise
}

const PLATFORM_RESUME_URLS = {
  boss: 'https://www.zhipin.com/web/geek/resume',
  job51: 'https://www.51job.com/resume/center',
  zhilian: 'https://i.zhaopin.com/resume',
  liepin: 'https://c.liepin.com/resume/edit',
}

const PLATFORM_DOMAINS = { boss: 'zhipin.com', job51: '51job.com', zhilian: 'zhaopin.com', liepin: 'liepin.com' }

const SECTION_NAMES = {
  advantages: { boss: ['个人优势'], job51: ['个人优势'], zhilian: ['个人优势'], liepin: ['优势亮点', '个人优势'] },
  skillsText: { boss: ['专业技能'], job51: ['技能经验', '专业技能'], zhilian: ['专业技能', '技能特长'], liepin: ['技能特长', '技能标签'] },
}

const ALL_SECTION_TITLES = new Set([
  '个人优势', '优势亮点', '自我评价', '求职意向', '期望职位', '求职期望', '求职状态', '专业技能', '技能经验', '技能特长', '技能标签',
  '项目经历', '工作经历', '工作/实习经历', '教育经历', '资格证书', '证书', '在校荣誉/职务', '语言能力', '个人作品', '自定义添加',
])

export function isNavSectionHeading(node) {
  if (!node) return true
  if (node.role === 'ListItem' || node.role === 'List') return true
  let p = node.parent
  for (let i = 0; i < 4 && p; i++) {
    if (p.role === 'ListItem') return true
    if (p.raw && p.raw.includes('helpText=')) return true
    if (p.label && p.label === '简历目录') return true
    p = p.parent
  }
  return false
}

export function findSectionHeading(docNodes, names = []) {
  const set = new Set(names)
  return docNodes.find(n => n.role === 'Text' && set.has(String(n.label || '').trim()) && !isNavSectionHeading(n)) || null
}

function nodeShortInteractiveText(n) {
  const parts = []
  if (n.label) parts.push(n.label)
  for (const c of (n.children || []).slice(0, 6)) {
    if (c.label && c.label.length <= 200) parts.push(c.label)
  }
  return [...new Set(parts)].join(' ').trim()
}

/** Pure trigger discovery (fresh node ids from docNodes). Never returns nav menu items or other sections' buttons. */
export function findSectionTrigger(docNodes, platform, fieldKey = 'advantages') {
  const names = SECTION_NAMES[fieldKey]?.[platform] || ['个人优势']
  const heading = findSectionHeading(docNodes, names)
  if (!heading) return { ok: false, reason: 'heading_not_found' }
  const startIdx = docNodes.indexOf(heading)
  // Window ends at the next section heading (if any) or 18 nodes after current heading, so we never steal next section's edit button.
  let endIdx = Math.min(docNodes.length, startIdx + 18)
  for (let i = startIdx + 2; i < endIdx; i++) {
    if (docNodes[i].role === 'Text' && ALL_SECTION_TITLES.has(String(docNodes[i].label || '').trim()) && !isNavSectionHeading(docNodes[i])) {
      endIdx = i
      break
    }
  }
  const windowNodes = docNodes.slice(startIdx + 1, endIdx)

  if (platform === 'boss') {
    // Boss section card itself is a ListItem with Invoke pattern -> clicking opens section editor modal.
    const card = windowNodes.find(n => n.role === 'ListItem' && n.raw.includes('"Invoke"') && (n.label.length >= 8 || nodeShortInteractiveText(n).length >= 8))
    if (card) return { ok: true, id: card.id, kind: 'section-card', triggerLabel: '栏目卡片' }
  }

  const clickable = windowNodes.find(n => {
    const isInv = n.raw.includes('"Invoke"') || n.role === 'Button' || n.role === 'Hyperlink'
    if (!isInv) return false
    const t = nodeShortInteractiveText(n)
    return t.length > 0 && t.length <= 16 && /(编辑|修改|添加|新增|完善)/.test(t) && !/立即|投递|沟通|道具|兑换/.test(t)
  })
  if (clickable) return { ok: true, id: clickable.id, kind: 'invoke-trigger', triggerLabel: nodeShortInteractiveText(clickable) }
  return { ok: false, reason: windowNodes.length ? 'trigger_not_text_matched' : 'empty_window_after_heading' }
}

const EXCLUDED_EDIT_RE = /(道具|VIP|兑换码|地址和搜索栏|搜索关键词|搜索职位)/i

export function pickTargetTextarea(controls = []) {
  const candidates = controls.filter(c => c.valueWritable !== false && !EXCLUDED_EDIT_RE.test(c.label || ''))
  if (!candidates.length) return null
  // Prefer long placeholder hint labels (typical section textarea) or non-empty body text over short field labels.
  return candidates.slice().sort((a, b) => {
    const sa = (a.label || '').length >= 12 ? 2 : (a.valueLen > 0 ? 1 : 0)
    const sb = (b.label || '').length >= 12 ? 2 : (b.valueLen > 0 ? 1 : 0)
    return (sb - sa) || (b.valueLen - a.valueLen) || (b.label.length - a.label.length)
  })[0]
}

function walkAll(root) {
  const out = [root]
  const stack = [...(root.children || [])]
  while (stack.length) {
    const n = stack.pop()
    out.push(n)
    if (n.children?.length) stack.push(...n.children)
  }
  return out
}

export const SAVE_LABELS_BY_PLATFORM = {
  boss: ['完成', '保存'],
  zhilian: ['保存并更新', '保存', '确定'],
  liepin: ['确定', '保存'],
  job51: ['保存', '确定', '完成'],
  default: ['保存', '完成'],
}

function effButtonText(n) {
  const parts = []
  if (n.label) parts.push(n.label)
  for (const c of (n.children || []).slice(0, 3)) if (c.label && c.label.length <= 10) parts.push(c.label)
  return [...new Set(parts)].join(' ').replace(/\s+/g, ' ').trim()
}

/** Find smallest NON-Document ancestor containing Cancel + explicit section-save button (strictly scopes clicks). */
export function findEditorScope(allNodes, targetEditId, { preferSaveLabel = '', allowedSaveLabels = SAVE_LABELS_BY_PLATFORM.default } = {}) {
  const target = allNodes.find(n => n.id === targetEditId)
  if (!target) return null
  let cur = target.parent
  let depth = 0
  while (cur && depth < 10) {
    if (cur.role !== 'Document') {
      const sub = walkAll(cur)
      const buttons = sub.filter(n => n !== target && (n.role === 'Button' || n.role === 'Hyperlink' || (n.role === 'Group' && n.raw.includes('"Invoke"'))))
        .map(n => ({ node: n, text: effButtonText(n) }))
        .filter(x => x.text.length > 0 && x.text.length <= 12)
      const cancelNode = buttons.find(x => x.text === '取消')?.node || null
      let saveNode = null
      if (preferSaveLabel) saveNode = buttons.find(x => x.text === preferSaveLabel)?.node || null
      if (!saveNode) {
        for (const lbl of allowedSaveLabels) {
          const hit = buttons.find(x => x.text === lbl)
          if (hit) { saveNode = hit.node; break }
        }
      }
      if (cancelNode && saveNode && cancelNode.id !== saveNode.id) return { root: cur, cancelNode, saveNode }
    }
    cur = cur.parent
    depth += 1
  }
  return null
}

// Pure bounds-based edit icon finder for 51job section headers (needs details:true UIA lines containing bounds=[x,y,w,h]).
export function findIconEditTriggerByBounds(treeText, headingLabel = '个人优势', { minHeadingX = 420 } = {}) {
  const lines = String(treeText || '').split('\n')
  const items = []
  for (const l of lines) {
    const m = l.match(/^\s*-\s+\[([^\]]+)\]\s+(\S+)(.*)$/)
    if (!m) continue
    const bm = m[3].match(/bounds=\[(-?\d+),\s*(-?\d+),\s*(\d+),\s*(\d+)\]/)
    if (!bm) continue
    const rest = m[3]
    const cleanLabel = (() => {
      const re = /"([^"]*)"/g; let mm
      while ((mm = re.exec(rest)) !== null) {
        if (rest[mm.index - 1] === '=') continue
        const b = rest.slice(0, mm.index); if (b.lastIndexOf('[') > b.lastIndexOf(']')) continue
        return mm[1].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/[\uE000-\uF8FF]/g, '').trim()
      }
      return ''
    })()
    items.push({ id: m[1], role: m[2], label: cleanLabel, x: Number(bm[1]), y: Number(bm[2]), w: Number(bm[3]), h: Number(bm[4]) })
  }
  const headings = items.filter(n => n.role === 'Text' && n.label === headingLabel && n.x >= minHeadingX).sort((a, b) => b.x - a.x)
  const heading = headings[0]
  if (!heading) return { ok: false, reason: 'bounds_heading_not_found' }
  const hCy = heading.y + heading.h / 2
  const candidates = items.filter(n => {
    const cy = n.y + n.h / 2
    const cx = n.x + n.w / 2
    if (Math.abs(cy - hCy) > 22 || n.x <= heading.x + heading.w + 6) return false
    if (n.w > 52 || n.h > 52 || n.w < 8 || n.h < 8) return false
    // Must be an icon-like node (unlabeled or button role), not a text label/link with words.
    if (n.label && n.role !== 'Button') return false
    if (n.role === 'Text' && n.label) return false
    return true
  })
  // Prefer clickable Invoke node if multiple; rightmost small icon in header band is the pencil button.
  candidates.sort((a, b) => (b.x + b.w) - (a.x + a.w))
  const best = candidates[0]
  if (!best) return { ok: false, reason: 'bounds_icon_not_found', bandCount: 0 }
  return { ok: true, id: best.id, kind: 'bounds-icon', role: best.role, cx: Math.round(best.x + best.w / 2), cy: Math.round(best.y + best.h / 2) }
}

function normText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim()
}

function isOfficialDomain(url, platform) {
  try {
    const host = new URL(url).hostname.toLowerCase()
    const d = PLATFORM_DOMAINS[platform]
    return host === d || host.endsWith('.' + d)
  } catch { return false }
}

function assertOwnedWindow(win, expectedWindowId) {
  if (!win || String(win.windowId) !== String(expectedWindowId)) {
    throw new Error(`窗口句柄校验失败：当前句柄 ${win?.windowId} 不等于本次隔离窗口 ${expectedWindowId}，已拒绝操作`)
  }
}

async function openIsolatedWindow(cua, appId = 'MSEdge', timeoutMs = 10000) {
  const apps = await cua.listApps()
  const edgeApp = apps.find(a => a.id === appId && a.isRunning !== false) || apps.find(a => /edge/i.test(`${a.displayName || ''} ${a.id || ''}`) && a.isRunning !== false)
  if (!edgeApp) return { ok: false, code: 'browser_not_running', message: '未检测到正在运行的 Edge（不会自动拉起浏览器），请先由你打开 Edge。' }
  const app = await cua.getApp(edgeApp.id)
  const beforeIds = (await app.getWindows()).map(w => w.windowId)
  await app.launch()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 500))
    const nowWins = await app.getWindows()
    const added = nowWins.filter(w => !beforeIds.includes(w.windowId))
    if (added.length) {
      const winId = added[added.length - 1].windowId
      const win = await app.getWindow(winId)
      assertOwnedWindow(win, winId)
      return { ok: true, app, win, winId }
    }
  }
  return { ok: false, code: 'isolated_window_timeout', message: '请求新窗口后未检测到新窗口 ID，已安全退出（未触碰现有窗口）。' }
}

async function closeIsolatedWindow(app, win, winId) {
  try {
    assertOwnedWindow(win, winId)
    const wins = await app.getWindows()
    // Never close if user's original browser windows are gone (safety guard).
    if (wins.length < 2 || !wins.some(w => w.windowId === winId)) return { closed: false, reason: 'window_guard' }
    const t = await win.getAccessibilityTree({ showDiff: false, maxElements: 400, maxDepth: 12 })
    const closeLine = t.split('\n').find(l => l.includes('Button') && l.includes('view_7'))
    const id = closeLine ? (closeLine.match(/\[([^\]]+)\]/) || [])[1] : null
    if (!id) return { closed: false, reason: 'close_btn_not_found' }
    await win.invoke(id)
    await new Promise(r => setTimeout(r, 1400))
    const left = (await app.getWindows()).some(w => w.windowId === winId)
    return { closed: !left }
  } catch (e) {
    return { closed: false, reason: String(e?.message || e).slice(0, 100) }
  }
}

async function navigateOwnWindow(win, winId, url, waitMs = 4200) {
  assertOwnedWindow(win, winId)
  const t0 = await win.getAccessibilityTree({ showDiff: false, maxElements: 800, maxDepth: 20 })
  const lines = t0.split('\n')
  const addr = lines.find(l => l.includes('view_1017')) || lines.find(l => l.includes('Edit') && l.includes('地址'))
  if (!addr) return { ok: false, reason: 'omnibox_not_found' }
  const id = (addr.match(/\[([^\]]+)\]/) || [])[1]
  assertOwnedWindow(win, winId)
  await win.setValue(id, url)
  await new Promise(r => setTimeout(r, 350))
  await win.pressKey('Enter')
  await new Promise(r => setTimeout(r, waitMs))
  assertOwnedWindow(win, winId)
  const full = await win.getAccessibilityTree({ showDiff: false, maxElements: 3500, maxDepth: 40 })
  const afterLine = full.split('\n').find(l => l.includes('view_1017')) || full.split('\n').find(l => l.includes('Edit') && l.includes('地址'))
  let currentUrl = ''
  if (afterLine) {
    const m = afterLine.match(/https?:\/\/[^\s"]+/)
    if (m) { try { currentUrl = new URL(m[0]).toString() } catch {} }
  }
  return { ok: Boolean(currentUrl), currentUrl, tree: full }
}

async function screenshotToFile(win, screenshotDir, baseName) {
  try {
    const fs = await import('node:fs/promises')
    const path = await import('node:path')
    const shot = await win.getScreenshot()
    if (!shot?.path) return ''
    await fs.mkdir(screenshotDir, { recursive: true })
    const safeBase = String(baseName).replace(/[^a-z0-9-]/gi, '-').slice(0, 80)
    const destName = `${safeBase}.png`
    await fs.copyFile(shot.path, path.join(screenshotDir, destName))
    return destName
  } catch { return '' }
}

/** Resume section closed loop in an isolated Edge window. Empty online fields get saved; non-empty get fill-verify-cancel unless overwriteNonEmpty. */
export async function runResumeClosedLoop(cua, options = {}) {
  const { tabs, inbox, delta } = await loadDeps()
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const { join } = path

  const defaultScreenshotDir = join(os.homedir(), '.dsh', 'storages', 'job-hub', 'screenshots')
  const screenshotDir = options.screenshotDir || defaultScreenshotDir
  const backupDir = options.backupDir || join(os.homedir(), '.dsh', 'storages', 'job-hub', 'resume-backups')
  const tmpDir = join(os.homedir(), '.dsh', 'tmp')
  await fs.mkdir(tmpDir, { recursive: true })
  await fs.mkdir(backupDir, { recursive: true })

  let fieldsMap = options.fieldsByPlatform || null
  let taskFieldKey = ''
  if (!fieldsMap && options.taskFile) {
    const bn = path.basename(String(options.taskFile))
    if (!/^job-hub-cua-task-[a-z0-9-]+\.json$/i.test(bn)) throw new Error('taskFile 文件名不在白名单内')
    const parsed = JSON.parse(await fs.readFile(join(tmpDir, bn), 'utf8'))
    fieldsMap = parsed.fieldsByPlatform || (parsed.platform && parsed.fields ? { [parsed.platform]: parsed.fields } : null)
    taskFieldKey = parsed.fieldKey || ''
  }
  const platforms = (options.platforms || ['boss', 'job51', 'zhilian', 'liepin']).filter(p => PLATFORM_RESUME_URLS[p]).slice(0, 4)
  const fieldKey = (options.fieldKey || taskFieldKey) === 'skillsText' ? 'skillsText' : 'advantages'
  const overwriteNonEmpty = options.overwriteNonEmpty === true

  const opened = await openIsolatedWindow(cua, options.appId || 'MSEdge')
  if (!opened.ok) return { ok: false, code: opened.code, message: opened.message, results: [] }
  const { app, win, winId } = opened
  const results = []
  const warnings = []

  try {
    for (const platform of platforms) {
      const values = (fieldsMap && fieldsMap[platform]) || options.fields || {}
      const textValue = String(values[fieldKey] || '').trim().slice(0, 3000)
      if (!textValue) {
        results.push({ platform, field: fieldKey, status: 'skipped', message: '模板中该字段为空，已跳过' })
        continue
      }
      const nav = await navigateOwnWindow(win, winId, PLATFORM_RESUME_URLS[platform], options.waitMs || 4800)
      if (!nav.ok || !isOfficialDomain(nav.currentUrl, platform)) {
        results.push({ platform, field: fieldKey, status: 'skipped', message: '页面域名未匹配预期官方平台，已安全跳过' })
        continue
      }
      const acc = inbox.parseAccountFromTree(platform, nav.tree)
      if (acc.status !== 'online') {
        results.push({ platform, field: fieldKey, status: 'skipped', accountStatus: acc.status, message: `平台当前状态 ${acc.status}（非在线），未执行填写` })
        continue
      }

      const nodes = tabs.parseUiaTreeNodes(nav.tree)
      const docNodes = nodes.filter(tabs.hasDocumentAncestor)
      let trig = findSectionTrigger(docNodes, platform, fieldKey)
      let usedDetailsTree = null
      if (!trig.ok && platform === 'job51') {
        const detailsTree = await win.getAccessibilityTree({ showDiff: false, maxElements: 2500, maxDepth: 36, details: true })
        usedDetailsTree = detailsTree
        trig = findIconEditTriggerByBounds(detailsTree, fieldKey === 'skillsText' ? '专业技能' : '个人优势')
      }
      if (!trig.ok) {
        results.push({ platform, field: fieldKey, status: 'skipped', accountStatus: acc.status, triggerReason: trig.reason, message: `未定位到安全的栏目编辑触发器（${trig.reason}），未做任何点击` })
        continue
      }

      // Action using ID from the exact snapshot just read (details snapshot for bounds-icon, nav.tree otherwise).
      assertOwnedWindow(win, winId)
      if (trig.kind === 'bounds-icon') {
        // Use element-id click on the icon inside the same Document snapshot; fallback invoke.
        if (typeof win.click === 'function') await win.click(trig.id).catch(() => win.invoke(trig.id))
        else await win.invoke(trig.id)
      } else {
        await win.invoke(trig.id)
      }
      await new Promise(r => setTimeout(r, options.openWaitMs || 2300))

      // Native showDiff delta observation for modal-open verification (compact summary only).
      const reader = delta.createDeltaReader(win)
      const modalDelta = await reader.delta()
      const openTree = await reader.fullLocal() // local ID lookup only — NEVER returned to caller
      const openNodes = tabs.parseUiaTreeNodes(openTree)
      const openControls = tabs.getPageEditControls(openTree)
      const target = pickTargetTextarea(openControls)
      const saveLabels = SAVE_LABELS_BY_PLATFORM[platform] || SAVE_LABELS_BY_PLATFORM.default
      const scopeOpts = { preferSaveLabel: saveLabels[0], allowedSaveLabels: saveLabels }
      const scope = target ? findEditorScope(openNodes, target.id, scopeOpts) : null

      if (!target || !scope) {
        // Navigating our OWN isolated tab away discards any transient editor state without saving.
        results.push({
          platform, field: fieldKey, status: 'skipped', triggerLabel: trig.triggerLabel,
          deltaMode: modalDelta.mode, deltaSummary: modalDelta.summary,
          message: !target ? '打开栏目后未找到可写正文输入框' : '未定位到同一弹窗内的取消与保存/完成按钮，已放弃自动保存',
        })
        continue
      }

      const freshControlNode = openNodes.find(n => n.id === target.id)
      const beforeText = freshControlNode?.value || ''
      const beforeLen = beforeText.length
      const shouldSave = beforeLen === 0 || overwriteNonEmpty

      // Backup original field value locally (private file under ~/.dsh/storages, never returned in text).
      const ts = Date.now()
      const backupName = `${platform}-${fieldKey}-${ts}.json`
      await fs.writeFile(join(backupDir, backupName), JSON.stringify({ platform, fieldKey, beforeValue: beforeText, backedUpAt: ts }, null, 2), 'utf8')

      // Set value and verify on fresh read.
      assertOwnedWindow(win, winId)
      await win.setValue(target.id, textValue)
      await new Promise(r => setTimeout(r, 600))
      const afterSetTree = await reader.fullLocal()
      const afterSetNodes = tabs.parseUiaTreeNodes(afterSetTree)
      const curControlNode = afterSetNodes.find(n => n.id === target.id)
      const currentVal = curControlNode?.value ?? ''
      const filledVerified = normText(currentVal) === normText(textValue) || (currentVal.length >= Math.floor(textValue.length * 0.98) && normText(currentVal).startsWith(normText(textValue).slice(0, 16)))
      const filledShot = await screenshotToFile(win, screenshotDir, `cua-fill-${platform}-${fieldKey}-${ts}-filled`)

      if (!filledVerified) {
        // Cancel our own draft inside modal scope (re-query fresh button id).
        const scopeNow = findEditorScope(afterSetNodes, target.id, scopeOpts)
        if (scopeNow) { assertOwnedWindow(win, winId); await win.invoke(scopeNow.cancelNode.id).catch(() => {}); await new Promise(r => setTimeout(r, 800)) }
        results.push({ platform, field: fieldKey, status: 'fill_unverified_cancelled', beforeLen, afterLen: currentVal.length, screenshotFiles: [filledShot].filter(Boolean), message: '输入后回读值与预期不一致，已点击取消撤销草稿，线上未改动' })
        continue
      }

      if (shouldSave) {
        const scopeNow = findEditorScope(afterSetNodes, target.id, scopeOpts)
        const saveBtnId = scopeNow?.saveNode?.id || scope.saveNode.id
        assertOwnedWindow(win, winId)
        await win.invoke(saveBtnId)
        await new Promise(r => setTimeout(r, 2600))
        const savedTree = await reader.fullLocal()
        const savedNodes = tabs.parseUiaTreeNodes(savedTree)
        const stillHasCancel = savedNodes.some(n => tabs.hasDocumentAncestor(n) && n.label.trim() === '取消')
        const snippet = normText(textValue).slice(0, 24)
        const textOnPage = savedNodes.filter(n => tabs.hasDocumentAncestor(n) && n.role === 'Text' && n.label.length >= 12).map(n => n.label).join('\n')
        const onlineVisible = textOnPage.includes(snippet)
        const savedOk = !stillHasCancel && onlineVisible
        const doneShot = await screenshotToFile(win, screenshotDir, `cua-fill-${platform}-${fieldKey}-${ts}-done`)

        if (!savedOk) {
          // Modal stayed open (validation/extra fields): cancel inside scope to leave page clean. If modal already closed, report visual-check honestly.
          const scopeAgain = findEditorScope(savedNodes, target.id, scopeOpts)
          let cancelledClean = false
          if (scopeAgain) {
            assertOwnedWindow(win, winId)
            await win.invoke(scopeAgain.cancelNode.id).catch(() => {})
            await new Promise(r => setTimeout(r, 1000))
            cancelledClean = true
          }
          results.push({
            platform, field: fieldKey, status: cancelledClean ? 'save_not_confirmed_cancelled' : 'save_needs_visual_check', beforeLen, afterLen: currentVal.length,
            modalClosed: !stillHasCancel, onlineVisible, screenshotFiles: [filledShot, doneShot].filter(Boolean), backupName,
            message: cancelledClean
              ? '点击保存后弹窗未关闭（可能有校验提示），已在弹窗内点取消清理草稿，线上未改动'
              : '弹窗已关闭，但正文片段暂未在当前可见文本节点命中（可能在折叠区），请查看截图核对保存结果',
          })
          continue
        }

        results.push({
          platform, field: fieldKey, status: 'saved_verified', beforeLen, afterLen: textValue.length,
          modalClosed: true, onlineVisible: true, triggerLabel: trig.triggerLabel,
          screenshotFiles: [filledShot, doneShot].filter(Boolean), backupName,
          message: beforeLen === 0
            ? `空字段已填入并通过弹窗关闭+正文回读双重验证（原文备份 ${backupName}）`
            : `已同步模板文案并通过弹窗关闭+正文回读双重验证（原值 ${beforeLen} 字已备份 ${backupName}）`,
        })
      } else {
        // Non-empty online field: fill-verified then Cancel so newer online text is never overwritten.
        const scopeNow = findEditorScope(afterSetNodes, target.id, scopeOpts)
        const cancelId = scopeNow?.cancelNode?.id || scope.cancelNode.id
        assertOwnedWindow(win, winId)
        await win.invoke(cancelId)
        await new Promise(r => setTimeout(r, 1300))
        const afterCancelTree = await reader.fullLocal()
        const afterCancelControls = tabs.getPageEditControls(afterCancelTree)
        const modalClosed = pickTargetTextarea(afterCancelControls.filter(c => c.id === target.id)) === null || afterCancelControls.length < openControls.length
        const snippetBefore = normText(beforeText).slice(0, 20)
        const pageTexts = tabs.parseUiaTreeNodes(afterCancelTree).filter(n => tabs.hasDocumentAncestor(n) && n.role === 'Text').map(n => n.label).join('\n')
        const originalIntact = !snippetBefore || pageTexts.includes(snippetBefore)
        results.push({
          platform, field: fieldKey, status: modalClosed && originalIntact ? 'verified_fill_then_cancel' : 'cancel_unverified',
          beforeLen, afterLen: currentVal.length, modalClosed, onlineOriginalIntact: originalIntact,
          triggerLabel: trig.triggerLabel, screenshotFiles: [filledShot].filter(Boolean), backupName,
          message: modalClosed && originalIntact
            ? '已实际填入并回读校验一致；因线上已有内容（避免覆盖较新口径）自动点击取消恢复原文，闭环验证通过'
            : '填入已验证，但关闭后页面回读未完全确认，请查看截图',
        })
      }
      if (options.intervalMs !== 0) await new Promise(r => setTimeout(r, Math.max(0, options.intervalMs ?? 1800)))
    }
  } finally {
    const closedRes = await closeIsolatedWindow(app, win, winId)
    warnings.push(closedRes.closed ? '隔离窗口已自动关闭，你的原浏览器窗口未动' : `隔离窗口自动关闭未完成（${closedRes.reason}），可手动关闭新开的隔离窗口`)
  }

  const stamp = Date.now()
  const filePath = join(tmpDir, `job-hub-fill-results-${stamp}.json`)
  await fs.writeFile(filePath, JSON.stringify({ kind: 'job-hub-fill', version: 1, createdAt: stamp, field: fieldKey, results }, null, 2), 'utf8')

  return {
    ok: true,
    filePath,
    field: fieldKey,
    resultCount: results.length,
    savedCount: results.filter(r => r.status === 'saved_verified').length,
    cancelVerifiedCount: results.filter(r => r.status === 'verified_fill_then_cancel').length,
    results: results.map(r => ({
      platform: r.platform, field: r.field, status: r.status, beforeLen: r.beforeLen, afterLen: r.afterLen,
      message: r.message, screenshotFiles: r.screenshotFiles || [], triggerLabel: r.triggerLabel || '', reason: r.triggerReason || '',
    })),
    notes: warnings,
  }
}

/** Accounts + inbox capture in an isolated Edge window (never touches tabs in user's existing windows). */
export async function captureAccountsAndInboxViaCua(cua, options = {}) {
  const { tabs, inbox } = await loadDeps()
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const { join } = path
  const tmpDir = options.tmpDir || join(os.homedir(), '.dsh', 'tmp')
  await fs.mkdir(tmpDir, { recursive: true })

  const mode = options.mode === 'accounts' ? 'accounts' : 'inbox'
  const platforms = (options.platforms || ['boss', 'job51', 'zhilian', 'liepin']).filter(p => PLATFORM_DOMAINS[p]).slice(0, 4)
  const learnedMessageUrls = options.messageUrls || {}

  const opened = await openIsolatedWindow(cua, options.appId || 'MSEdge')
  if (!opened.ok) return { ok: false, code: opened.code, filePath: '', message: opened.message, accounts: [], threadCount: 0 }
  const { app, win, winId } = opened
  const accountsOut = []
  const threadsOut = []
  const warnings = []

  const verifiedDefaults = {
    boss: 'https://www.zhipin.com/web/geek/chat',
    job51: 'https://we.51job.com/pc/message',
    zhilian: 'https://i.zhaopin.com/im',
    liepin: 'https://c.liepin.com/message/',
  }
  const isMessageRoute = (urlStr, targetUrl) => {
    try {
      const u = new URL(urlStr)
      const t = new URL(targetUrl)
      if (u.origin + u.pathname === t.origin + t.pathname) return true
      return /\/(chat|message|im)(\/|$|[.?])|im\./i.test(u.pathname + ' ' + u.hostname)
    } catch { return false }
  }

  try {
    for (const platform of platforms) {
      const targetMessageUrl = learnedMessageUrls[platform] || verifiedDefaults[platform]
      if (!targetMessageUrl || !isOfficialDomain(targetMessageUrl, platform)) {
        accountsOut.push({ accountId: platform, platform, status: 'unknown', reason: '未配置官方消息页 URL' })
        continue
      }
      const homeNav = await navigateOwnWindow(win, winId, PLATFORM_RESUME_URLS[platform], options.waitMs || 4500)
      let accResume = { status: 'unknown', accountName: '', unreadCount: 0 }
      if (homeNav.ok && isOfficialDomain(homeNav.currentUrl, platform)) accResume = inbox.parseAccountFromTree(platform, homeNav.tree)
      const nav = await navigateOwnWindow(win, winId, targetMessageUrl, options.waitMs || 5000)
      if (!nav.ok || !isOfficialDomain(nav.currentUrl, platform)) {
        accountsOut.push({ accountId: platform, platform, status: accResume.status || 'unknown', reason: '消息页域名未匹配预期官方域名，已安全跳过' })
        warnings.push(`${platform}：消息页域名守卫跳过`)
        continue
      }
      const chatAcc = inbox.parseAccountFromTree(platform, nav.tree)
      const acc = {
        status: accResume.status === 'online' ? 'online' : chatAcc.status,
        accountName: accResume.accountName || (chatAcc.accountName && chatAcc.accountName !== '职位推荐' ? chatAcc.accountName : ''),
        unreadCount: Math.max(accResume.unreadCount || 0, chatAcc.unreadCount || 0),
      }
      let cleanMessageUrl = ''
      try { const u = new URL(nav.currentUrl); cleanMessageUrl = `${u.origin}${u.pathname}` } catch {}

      if (mode === 'inbox' && acc.status === 'online' && chatAcc.status !== 'logged_out' && chatAcc.status !== 'risk') {
        if (isMessageRoute(nav.currentUrl, targetMessageUrl)) {
          const parsed = inbox.parseInboxListFromTree(platform, nav.tree, { maxThreads: options.maxThreadsPerPlatform || 40 })
          for (const t of parsed) threadsOut.push({ ...t, accountId: platform })
          if (!parsed.length) warnings.push(`${inbox.INBOX_PLATFORM_DEFS[platform].label}：已进入真实消息页但未解析到会话卡片（可重试或手动录入）`)
        } else {
          warnings.push(`${inbox.INBOX_PLATFORM_DEFS[platform].label}：落地 URL 非消息路由（${cleanMessageUrl.slice(0, 50)}），已拒绝把非消息页解析成会话`)
        }
      } else if (mode === 'inbox') {
        warnings.push(`${inbox.INBOX_PLATFORM_DEFS[platform].label}：登录状态为 ${acc.status}，跳过私信列表读取`)
      }

      accountsOut.push({
        accountId: platform,
        platform,
        label: inbox.INBOX_PLATFORM_DEFS[platform].label + '主账号',
        accountName: acc.accountName || '',
        status: acc.status,
        unreadCount: acc.unreadCount || 0,
        lastCheckTime: Date.now(),
        messageUrl: cleanMessageUrl || targetMessageUrl,
        source: 'cua-isolated',
        reason: acc.reason || '',
      })
      if (options.intervalMs !== 0) await new Promise(r => setTimeout(r, Math.max(0, options.intervalMs ?? 1500)))
    }
  } finally {
    const closedRes = await closeIsolatedWindow(app, win, winId)
    warnings.push(closedRes.closed ? '隔离窗口已自动关闭' : `隔离窗口未自动关闭（${closedRes.reason}）`)
  }

  const stamp = Date.now()
  const filePath = join(tmpDir, `job-hub-inbox-${mode}-${stamp}.json`)
  await fs.writeFile(filePath, JSON.stringify({ kind: 'job-hub-inbox', version: 2, mode, capturedAt: stamp, source: 'cua-isolated', accounts: accountsOut, threads: threadsOut }, null, 2), 'utf8')

  return {
    ok: true,
    mode,
    filePath,
    threadCount: threadsOut.length,
    byPlatformThreads: platforms.map(p => ({ platform: p, count: threadsOut.filter(t => t.platform === p).length })),
    accounts: accountsOut.map(a => ({ platform: a.platform, status: a.status, accountName: a.accountName, unreadCount: a.unreadCount, messageUrl: a.messageUrl || '' })),
    warningCount: warnings.length,
    warnings: warnings.slice(0, 8),
    note: '同步包已写入 ~/.dsh/tmp，求职面板自动导入；原始页面树未离开 CUA 进程。',
  }
}
