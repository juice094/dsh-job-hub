// CUA native showDiff delta session helpers.
// Pure helpers are unit-testable in node:test; createDeltaReader keeps all raw trees/strings INSIDE CUA memory only.

export const FIXED_DELTA_LIMITS = Object.freeze({ maxElements: 3500, maxDepth: 40 })

export function isFullTreeFallback(text) {
  const s = String(text || '')
  if (s.startsWith('Diff too large.')) return true
  const first = s.split('\n').map(l => l.trim()).find(Boolean) || ''
  return /^-\s+\[/.test(first)
}

// Extract ONLY standalone label string after role & attrs: skip attr="v" (preceded by '=') and patterns=[...] brackets.
export function extractCleanLabel(rest) {
  const s = String(rest || '')
  const re = /"([^"]*)"/g
  let m
  while ((m = re.exec(s)) !== null) {
    if (s[m.index - 1] === '=') continue
    const before = s.slice(0, m.index)
    if (before.lastIndexOf('[') > before.lastIndexOf(']')) continue
    return decodeLabelText(m[1])
  }
  return ''
}

export function decodeLabelText(text) {
  return String(text || '')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/[\uE000-\uF8FF\uFFFC]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim()
}

const DELTA_LINE_RE = /^(ChildAdded|ChildRemoved|PropertyChanged|TextChanged|ChildrenReordered)\s*(?:\[([^\]]+)\]\s*)?(\S+)?(.*)$/

export function parseDeltaEvents(diffText) {
  const events = []
  for (const line of String(diffText || '').split('\n')) {
    const t = line.trim()
    if (!t) continue
    const m = t.match(DELTA_LINE_RE)
    if (!m) continue
    const tail = m[4] || ''
    const vm = tail.match(/\s=\s"([^"]*)"/)
    const valRaw = vm ? decodeLabelText(vm[1]) : ''
    events.push({
      event: m[1],
      id: m[2] || '',
      role: m[3] || '',
      label: extractCleanLabel(tail).slice(0, 60),
      valueLen: valRaw.length,
    })
  }
  return events
}

export function summarizeDeltaEvents(events, { sampleLimit = 12 } = {}) {
  const byType = {}
  const changedEditIds = new Set()
  const labels = []
  for (const e of events || []) {
    byType[e.event] = (byType[e.event] || 0) + 1
    if (e.role === 'Edit' && e.id) changedEditIds.add(e.id)
    if (e.label && e.label.length <= 28 && !/^\d+$/.test(e.label) && !labels.includes(e.label)) labels.push(e.label)
  }
  return {
    totalEvents: (events || []).length,
    byType,
    changedEditCount: changedEditIds.size,
    changedEditIds: [...changedEditIds].slice(0, 8),
    sampleLabels: labels.slice(0, sampleLimit),
  }
}

/** Factory bound to ONE window handle (never share across windows: CUA facade shares one snapshot per App). */
export function createDeltaReader(win, { limits = FIXED_DELTA_LIMITS } = {}) {
  const fixed = { maxElements: limits.maxElements, maxDepth: limits.maxDepth }
  let lastFullTree = ''
  return {
    async baseline() {
      lastFullTree = await win.getAccessibilityTree({ ...fixed, showDiff: false })
      // Re-establish showDiff subscription baseline once without exposing tree.
      const s = await win.getAccessibilityTree({ ...fixed, showDiff: true })
      if (!isFullTreeFallback(s)) { /* subscription ready */ }
      else lastFullTree = s
      return { treeChars: lastFullTree.length }
    },
    async delta() {
      const text = await win.getAccessibilityTree({ ...fixed, showDiff: true })
      if (isFullTreeFallback(text)) {
        lastFullTree = text
        return { mode: 'full_fallback', treeChars: text.length, events: [], summary: { totalEvents: 0, byType: {}, fallbackFullTree: true, treeChars: text.length, sampleLabels: [] } }
      }
      const events = parseDeltaEvents(text)
      return { mode: 'delta', treeChars: text.length, events, summary: summarizeDeltaEvents(events) }
    },
    async fullLocal() {
      lastFullTree = await win.getAccessibilityTree({ ...fixed, showDiff: false })
      return lastFullTree // local CUA memory only — callers must NEVER pass this to inspect() or return it to Host.
    },
    getLastFullLocal() { return lastFullTree },
  }
}
