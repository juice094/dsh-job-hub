// Bounded JSON body reader and response helpers.

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function readJsonBody(req, maxBytes = 262144) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'payload_too_large', 'request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('body must be a JSON object')
    }
    return parsed
  } catch {
    throw new HttpError(400, 'invalid_json', 'invalid JSON object body')
  }
}

export function writeJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

export function writeOk(res, data, status = 200) {
  writeJson(res, status, { ok: true, data })
}

export function writeError(res, status, code, message) {
  writeJson(res, status, { ok: false, error: { code, message } })
}
