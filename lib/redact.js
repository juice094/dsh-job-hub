// Redact credential-like fields and bound audit payloads before persistence.

const SENSITIVE_KEY = /pass(?:word)?|cookie|token|secret|authorization|api[_-]?key|credential/i
const MAX_DEPTH = 5
const MAX_STRING = 1000
const MAX_ITEMS = 50

export function redactValue(value, depth = 0, seen = new WeakSet(), maxString = 1000, maxItems = MAX_ITEMS) {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value.length > maxString ? `${value.slice(0, maxString)}…` : value
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value !== 'object') return String(value)
  if (depth >= MAX_DEPTH) return '[depth]'
  if (seen.has(value)) return '[circular]'
  seen.add(value)
  if (Array.isArray(value)) {
    return value.slice(0, maxItems).map(item => (item === undefined ? null : redactValue(item, depth + 1, seen, maxString, maxItems)))
  }
  const out = {}
  for (const [key, entry] of Object.entries(value).slice(0, maxItems)) {
    if (entry === undefined) continue
    out[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : redactValue(entry, depth + 1, seen, maxString, maxItems)
  }
  return out
}

export function sanitizeHttpUrl(url) {
  const u = new URL(String(url ?? ''))
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('only http:// or https:// URLs are allowed')
  }
  u.username = ''
  u.password = ''
  return u.toString()
}

export function canonicalUrl(url) {
  const u = new URL(sanitizeHttpUrl(url))
  u.hash = ''
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_\w+|from|source|spm|_)$/i.test(key)) u.searchParams.delete(key)
  }
  return u.toString()
}
