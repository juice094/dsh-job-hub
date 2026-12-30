// Browser tab management & page control helpers for Edge via DSH CUA (UIA).
// Pure parsing functions have zero imports; CUA helpers take `win` explicitly.
// Key lessons from live Edge UIA: always use IDs from the FRESH snapshot and verify selected=true + URL after switching.

export const PLATFORM_URL_DOMAINS = {
  boss: 'zhipin.com',
  job51: '51job.com',
  zhilian: 'zhaopin.com',
  liepin: 'liepin.com',
}

export function cleanTabTitle(label) {
  return String(label || '').replace(/\s*-\s*内存使用量.*$/, '').replace(/\s*-\s*Memory usage.*$/i, '').trim()
}

export function matchPlatformByUrl(rawUrl) {
  let host = ''
  try { host = new URL(String(rawUrl || '')).hostname.toLowerCase() } catch { return '' }
  for (const [key, dom] of Object.entries(PLATFORM_URL_DOMAINS)) {
    if (host === dom || host.endsWith('.' + dom)) return key
  }
  return ''
}

export function safeHostPath(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''))
    return `${u.hostname}${u.pathname}`.slice(0, 120)
  } catch { return '' }
}

export function parseUiaTreeNodes(treeText) {
  const nodes = []
  const stack = []
  for (const line of String(treeText || '').split('\n')) {
    const m = line.match(/^(\s*)-\s+\[([^\]]+)\]\s+(\S+)(.*)$/)
    if (!m) continue
    const indent = m[1].length
    const rest = m[4]
    const label = decodeUiaLabel(extractNodeLabel(rest))
    const vm = rest.match(/\s=\s"([^"]*)"/)
    const value = decodeUiaLabel(vm ? vm[1] : '')
    const urlMatch = rest.match(/https?:\/\/[^\s"]+/)
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    const node = {
      id: m[2],
      role: m[3],
      label,
      value,
      url: urlMatch ? urlMatch[0].replace(/["',]+$/, '') : '',
      selected: /\bselected=true\b/.test(rest),
      valueWritable: /\bvalueWritable=true\b/.test(rest),
      indent,
      raw: rest.slice(0, 400),
      parent: stack.length ? stack[stack.length - 1] : null,
      children: [],
    }
    if (stack.length) stack[stack.length - 1].children.push(node)
    nodes.push(node)
    stack.push(node)
  }
  return nodes
}

// Extract ONLY standalone quoted label — never attr="v" (preceded by '=') and never strings inside patterns=[...] arrays.
export function extractNodeLabel(rest) {
  const s = String(rest || '')
  const re = /"([^"]*)"/g
  let m
  while ((m = re.exec(s)) !== null) {
    if (s[m.index - 1] === '=') continue
    const before = s.slice(0, m.index)
    if (before.lastIndexOf('[') > before.lastIndexOf(']')) continue
    return m[1]
  }
  return ''
}

export function decodeUiaLabel(text) {
  return String(text || '')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/[\uE000-\uF8FF\uFFFC]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim()
}

export function parseBrowserTabs(treeText) {
  return parseUiaTreeNodes(treeText)
    .filter(n => n.role === 'TabItem')
    .map(n => ({ id: n.id, label: cleanTabTitle(n.label), rawLabel: n.label, selected: n.selected, node: n }))
}

export function extractBrowserUrl(treeText) {
  const lines = String(treeText || '').split('\n')
  const addr = lines.find(l => l.includes('view_1017')) || lines.find(l => l.includes('Edit') && /地址/.test(l))
  if (addr) {
    const m = addr.match(/https?:\/\/[^\s"]+/) || addr.match(/=\s*"([^"]+)"/)
    if (m) {
      const raw = m[1] || m[0]
      try { return new URL(raw).toString() } catch { return '' }
    }
  }
  // Fallback: find url on a browser-chrome node (not Document children)
  const nodes = parseUiaTreeNodes(treeText)
  const ed = nodes.find(n => n.role === 'Edit' && (n.label.includes('地址') || n.raw.includes('view_1017')))
  if (ed && ed.value) { try { return new URL(ed.value).toString() } catch {} }
  return ''
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, Math.max(0, ms)))
}

/** Switch to a specific browser tab safely: fresh IDs per attempt, poll for selected=true and optional URL host change. */
export async function selectBrowserTab(win, target = {}, { timeoutMs = 7000, settleMs = 900, expectedUrlPrefix = '' } = {}) {
  const smallTree = async () => win.getAccessibilityTree({ maxElements: 900, maxDepth: 22 })
  const matchTab = (tabs) => {
    if (target.tabId) {
      const byLabel = target.label ? tabs.find(t => t.label === cleanTabTitle(target.label)) : null
      return tabs.find(t => t.id === target.tabId) || byLabel || null
    }
    if (target.label) return tabs.find(t => t.label === target.label) || tabs.find(t => t.label.includes(target.label)) || null
    if (Number.isInteger(target.index)) return tabs[target.index] || null
    return null
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const tNow = await smallTree()
    const tabsNow = parseBrowserTabs(tNow)
    const targetTab = matchTab(tabsNow)
    if (!targetTab) return { ok: false, reason: 'tab_not_found', pageUrl: extractBrowserUrl(tNow) }
    const tabsBefore = tabsNow.map(t => t.label).join('|')
    if (!targetTab.selected) await win.invoke(targetTab.id)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await sleep(400)
      const tPoll = await smallTree()
      const tabsPoll = parseBrowserTabs(tPoll)
      const cur = matchTab(tabsPoll)
      const selNow = tabsPoll.find(t => t.selected)
      const url = extractBrowserUrl(tPoll)
      const sameTarget = cur ? cur.selected : (selNow && target.label && cleanTabTitle(selNow.label) === cleanTabTitle(target.label))
      const urlOk = !expectedUrlPrefix || url.startsWith(expectedUrlPrefix)
      const changedFromTabsBefore = targetTab.selected || tabsBefore !== tabsPoll.map(t => t.label).join('|') || urlOk
      if (sameTarget && urlOk && (changedFromTabsBefore || !expectedUrlPrefix)) {
        await sleep(settleMs)
        const fullTree = await win.getAccessibilityTree({ maxElements: 1800, maxDepth: 32 })
        return { ok: true, tabId: cur?.id || targetTab.id, tabLabel: cur?.label || targetTab.label, pageUrl: extractBrowserUrl(fullTree), tree: fullTree }
      }
    }
  }
  const lastTree = await smallTree()
  return { ok: false, reason: 'tab_switch_unverified', pageUrl: extractBrowserUrl(lastTree) }
}

/** Restore originally selected tab by label (labels are more stable than RuntimeIds after multiple switches). */
export async function restoreOriginalTab(win, originalTabLabel, options = {}) {
  if (!originalTabLabel) return { ok: true }
  const r = await selectBrowserTab(win, { label: cleanTabTitle(originalTabLabel) }, { timeoutMs: 6000, settleMs: 500, ...options })
  return r
}

export function hasDocumentAncestor(node) {
  let p = node.parent
  while (p) {
    if (p.role === 'Document') return true
    p = p.parent
  }
  return false
}

/** Page Edit controls strictly inside the web Document (excludes omnibox, find bar, browser chrome). */
export function getPageEditControls(treeText) {
  const nodes = parseUiaTreeNodes(treeText)
  return nodes.filter(n => (n.role === 'Edit' || n.role === 'TextArea') && hasDocumentAncestor(n) && !n.raw.includes('view_1017'))
    .map(n => {
      const ctx = []
      const collectNear = (container) => {
        for (const ch of container.children || []) {
          if (ch === n) continue
          if ((ch.role === 'Text' || ch.role === 'Button') && ch.label && ch.label.length <= 40 && !ctx.includes(ch.label)) ctx.push(ch.label)
          if (ctx.length < 6 && ch.children?.length && ch.role !== 'Edit') collectNear(ch)
          if (ctx.length >= 6) break
        }
      }
      if (n.parent) collectNear(n.parent)
      return {
        id: n.id,
        label: n.label.slice(0, 80),
        valueWritable: n.valueWritable,
        valueLen: n.value.length,
        context: ctx.slice(0, 6),
      }
    })
}

/** Page buttons/links inside Document matching label predicate or regex. */
export function findPageActionControls(treeText, pattern = /编辑|修改|新增|保存|取消|消息|沟通/) {
  const nodes = parseUiaTreeNodes(treeText)
  return nodes.filter(n => (n.role === 'Button' || n.role === 'Hyperlink' || n.role === 'MenuItem' || n.role === 'SplitButton') && hasDocumentAncestor(n) && n.label && pattern.test(n.label))
    .slice(0, 120)
    .map(n => ({ id: n.id, role: n.role, label: n.label.slice(0, 40) }))
}

/** Open a fresh Edge tab via browser chrome 新建标签页 button (never touches user's existing tabs). */
export async function openNewBrowserTab(win, { timeoutMs = 7000 } = {}) {
  const small = async () => win.getAccessibilityTree({ maxElements: 900, maxDepth: 22 })
  const t0 = await small()
  const beforeCount = parseBrowserTabs(t0).length
  const nodes0 = parseUiaTreeNodes(t0)
  const newBtn = nodes0.find(n => n.role === 'Button' && /新建标签页|新标签页|New tab/i.test(n.label) && !hasDocumentAncestor(n))
  if (!newBtn) return { ok: false, reason: 'new_tab_button_not_found' }
  await win.invoke(newBtn.id)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(400)
    const t1 = await small()
    const tabs = parseBrowserTabs(t1)
    if (tabs.length > beforeCount) {
      await sleep(800)
      const full = await win.getAccessibilityTree({ maxElements: 1200, maxDepth: 28 })
      return { ok: true, tabCountBefore: beforeCount, tabCountAfter: tabs.length, tree: full }
    }
  }
  return { ok: false, reason: 'new_tab_count_timeout' }
}

/** Navigate current tab via omnibox setValue + Enter (only used on temp tabs we opened). */
export async function navigateCurrentTab(win, url, { waitMs = 4000 } = {}) {
  const t0 = await win.getAccessibilityTree({ maxElements: 800, maxDepth: 20 })
  const lines = t0.split('\n')
  const addr = lines.find(l => l.includes('view_1017')) || lines.find(l => l.includes('Edit') && l.includes('地址'))
  if (!addr) return { ok: false, reason: 'address_bar_not_found' }
  const id = (addr.match(/\[([^\]]+)\]/) || [])[1]
  await win.setValue(id, url)
  await sleep(300)
  await win.pressKey('Enter')
  await sleep(Math.max(1500, waitMs))
  const full = await win.getAccessibilityTree({ maxElements: 1800, maxDepth: 32 })
  return { ok: true, pageUrl: extractBrowserUrl(full), tree: full }
}

/** Close the currently selected browser tab via its TabItem close button. Never falls back to blind keyboard shortcuts. */
export async function closeCurrentBrowserTab(win, { timeoutMs = 5000 } = {}) {
  const small = async () => win.getAccessibilityTree({ maxElements: 900, maxDepth: 22 })
  const t0 = await small()
  const beforeCount = parseBrowserTabs(t0).length
  const nodes0 = parseUiaTreeNodes(t0)
  const sel = nodes0.find(n => n.role === 'TabItem' && n.selected)
  if (!sel) return { ok: false, closed: false, reason: 'no_selected_tab' }
  const closeBtn = sel.children.flatMap(function flat(n) { return [n, ...(n.children || []).flatMap(flat)] })
    .find(n => n.role === 'Button' && /关闭|Close/i.test(n.label || ''))
  if (!closeBtn) return { ok: false, closed: false, reason: 'close_button_not_found' }
  await win.invoke(closeBtn.id)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(350)
    const t1 = await small()
    if (parseBrowserTabs(t1).length < beforeCount) return { ok: true, closed: true }
  }
  return { ok: false, closed: false, reason: 'tab_count_timeout' }
}
