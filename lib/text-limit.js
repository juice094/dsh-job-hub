// Pure text limit helper kept dependency-free for browser/unit tests.

export function fitTextToLimit(text, limit) {
  const s = String(text ?? '').trim()
  const max = Math.max(10, Number(limit) || 1000)
  if (s.length <= max) return s
  const windowText = s.slice(0, max)
  const lastStop = Math.max(windowText.lastIndexOf('。'), windowText.lastIndexOf('\n'))
  if (lastStop >= Math.floor(max * 0.6)) return windowText.slice(0, lastStop + 1).trim()
  return windowText.trim()
}
