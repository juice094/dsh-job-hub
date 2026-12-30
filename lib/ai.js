// Local Ollama embeddings & chat polish (loopback-only URL guard; graceful offline fallback).

import { createHash } from 'node:crypto'

export const DEFAULT_AI_SETTINGS = {
  ollamaUrl: 'http://127.0.0.1:11434',
  embedModel: 'qwen3-embedding:0.6b',
  chatModel: 'qwen3.5:4b',
}

function assertLoopbackHttp(url) {
  const u = new URL(String(url ?? ''))
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(u.hostname)) {
    throw new Error('AI 服务地址仅允许本机回环 http://127.0.0.1 或 http://localhost（保护简历隐私不出本机）')
  }
  return u.origin
}

function norm(vec) {
  let s = 0
  for (const x of vec) s += x * x
  const n = Math.sqrt(s) || 1
  return vec.map(x => x / n)
}

function cosine(a, b) {
  const n = Math.min(a.length, b.length)
  let dot = 0
  for (let i = 0; i < n; i++) dot += a[i] * b[i]
  return dot
}

export function buildResumeText(resume = {}) {
  const skills = Array.isArray(resume.skills) ? resume.skills.join('、') : ''
  const exp = Array.isArray(resume.experiences) ? resume.experiences.map(e => `${e?.title || ''} ${e?.summary || ''}`).join('\n') : ''
  return [resume.expectRole ? `期望岗位：${resume.expectRole}` : '', skills ? `技能：${skills}` : '', resume.advantages || resume.summary || '', exp]
    .filter(Boolean).join('\n').slice(0, 6000) || '技术岗位候选人'
}

export function createLocalAi({ fetchImpl = globalThis.fetch, settings = {}, now = () => Date.now() } = {}) {
  let cache = new Map()

  function cfg(overrides = {}) {
    const merged = { ...DEFAULT_AI_SETTINGS, ...settings, ...overrides }
    return { ...merged, ollamaUrl: assertLoopbackHttp(merged.ollamaUrl) }
  }

  async function embedTexts(texts, opts = {}) {
    const c = cfg(opts)
    const res = await fetchImpl(`${c.ollamaUrl}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: c.embedModel, input: texts, truncate: true }),
      signal: AbortSignal.timeout(opts.timeoutMs || 60000),
    })
    if (!res.ok) throw new Error(`Ollama embed HTTP ${res.status}`)
    const data = await res.json()
    const vectors = data.embeddings || (data.embedding ? [data.embedding] : null)
    if (!Array.isArray(vectors) || vectors.length !== texts.length) throw new Error('Ollama 返回向量数量与输入不一致')
    return vectors.map(v => norm(v.map(Number)))
  }

  async function scoreJobsSemantic(jobs, resumeText, opts = {}) {
    const c = cfg(opts)
    if (!jobs.length) return { ok: true, scores: {}, model: c.embedModel, computed: 0, cached: 0 }
    const resumeKey = `r:${createHash('sha256').update(resumeText).digest('hex')}`
    const texts = jobs.map(j => `${j.title}\n${j.company}\n${String(j.jdText || '').slice(0, 3500)}`)
    const keys = texts.map(t => createHash('sha256').update(t).digest('hex'))
    const toComputeTexts = []
    const toComputeKeys = []
    if (!cache.has(resumeKey)) { toComputeTexts.push(resumeText); toComputeKeys.push(resumeKey) }
    let jobComputedCount = 0
    for (let i = 0; i < jobs.length; i++) {
      if (!cache.has(keys[i])) { toComputeTexts.push(texts[i]); toComputeKeys.push(keys[i]); jobComputedCount += 1 }
    }

    for (let start = 0; start < toComputeTexts.length; start += 16) {
      const batch = toComputeTexts.slice(start, start + 16)
      const vectors = await embedTexts(batch, { ...opts, timeoutMs: opts.timeoutMs || 60000 })
      for (let b = 0; b < batch.length; b++) {
        if (cache.size > 3000) cache = new Map()
        cache.set(toComputeKeys[start + b], vectors[b])
      }
    }

    const rv = cache.get(resumeKey)
    const scores = {}
    jobs.forEach((j, i) => {
      const sim = cosine(rv, cache.get(keys[i]))
      scores[j.id] = Math.round(Math.max(0, Math.min(1, (sim - 0.2) / 0.6)) * 100)
    })
    return { ok: true, scores, model: c.embedModel, computed: jobComputedCount, time: now() }
  }

  async function chat(system, user, opts = {}) {
    const c = cfg(opts)
    const res = await fetchImpl(`${c.ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: c.chatModel, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      signal: AbortSignal.timeout(opts.timeoutMs || 90000),
    })
    if (!res.ok) throw new Error(`Ollama chat HTTP ${res.status}`)
    const data = await res.json()
    const text = String(data?.message?.content ?? '').trim()
    if (!text) throw new Error('本地模型返回为空')
    return { ok: true, text, model: c.chatModel }
  }

  async function polishResume({ job, resumeText, mode = 'job' }, opts = {}) {
    const system = '你是资深技术简历顾问。只基于候选人提供的真实技能与经历进行针对性表达优化，严禁编造候选人没写过的公司、项目、技术栈或量化数字。直接输出中文 Markdown，简洁可落地。'
    const user = mode === 'summary'
      ? `请根据以下候选人简历信息，写一段适合填在招聘平台「个人优势/自我评价」栏目的文字（120-200字，突出技能广度与工程落地能力），并附 5-8 个技能标签建议。\n\n候选人信息：\n${resumeText}`
      : `目标岗位：${job?.title || ''} @ ${job?.company || ''}\n岗位 JD 摘要：\n${String(job?.jdText || '').slice(0, 2500)}\n\n候选人真实简历摘要：\n${resumeText}\n\n请输出：\n1. **针对该岗位的个人优势文案**（120-200字，可直接填入在线简历「个人优势」，仅在已有事实范围内侧重）；\n2. **3 条经历/项目亮点改写建议**（结合 JD 关键词，不编造数据）；\n3. **关键词差距核对**（列出 JD 提到但简历未明确体现的条目，提醒“确实会再补，不会别写”）。`
    return chat(system, user, opts)
  }

  async function polishMessage({ job, draft }, opts = {}) {
    const system = '你是求职沟通助手。帮候选人把给 HR 的初次打招呼话术改写得礼貌、具体、不模板化，控制在 100 字以内，只输出最终话术正文，不要解释。不得编造候选人未提供的资历。'
    const user = `岗位：${job?.title || ''}（${job?.company || ''}）\n岗位要点：${String(job?.jdText || '').slice(0, 800)}\n候选人初稿：${draft}`
    return chat(system, user, { ...opts, timeoutMs: opts.timeoutMs || 60000 })
  }

  async function health() {
    try {
      const c = cfg()
      const res = await fetchImpl(`${c.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(3000) })
      return { ok: res.ok, url: c.ollamaUrl, embedModel: c.embedModel, chatModel: c.chatModel }
    } catch (e) {
      return { ok: false, error: String(e?.message ?? e).slice(0, 120) }
    }
  }

  return { scoreJobsSemantic, polishResume, polishMessage, health, embedTexts }
}
