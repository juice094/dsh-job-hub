// Local embedding-based recommendation & semantic search from favorites and application history.
// Pure scoring helpers (unit-testable offline) + cached Ollama embed wrapper (loopback via localAi).

export const APPLIED_TRACKS = new Set(['applied', 'test', 'interview', 'offer'])
export const DEFAULT_FEEDBACK_WEIGHTS = { favorite: 1, applied: 2 }

export function l2Normalize(vec = []) {
  let sum = 0
  for (const x of vec) sum += x * x
  const n = Math.sqrt(sum) || 1
  return Array.from(vec, x => Number(x) / n)
}

export function cosineSimilarity(a = [], b = []) {
  const len = Math.min(a.length, b.length)
  if (!len) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < len; i++) {
    const x = Number(a[i]) || 0, y = Number(b[i]) || 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom > 0 ? dot / denom : 0
}

export function buildJobEmbedText(job = {}) {
  const tags = Array.isArray(job.tags) ? job.tags.join(' ') : ''
  return `${job.title || ''}\n${job.company || ''}\n${tags}\n${String(job.jdText || '').slice(0, 2000)}`.slice(0, 3200)
}

export function isAppliedHistory(job) {
  return APPLIED_TRACKS.has(String(job?.trackStatus || ''))
}

// Positive seeds: favorites weight 1, applied history weight 2 (deduped by job id, never double-counted).
export function selectFeedbackSeeds(jobs = []) {
  const list = Array.isArray(jobs) ? jobs : []
  const favorites = list.filter(j => j && j.favorite)
  const applied = list.filter(j => j && isAppliedHistory(j))
  const byId = new Map()
  for (const f of favorites) {
    byId.set(String(f.id), { job: f, weight: DEFAULT_FEEDBACK_WEIGHTS.favorite, kind: 'favorite', alsoFavorite: true })
  }
  for (const a of applied) {
    byId.set(String(a.id), { job: a, weight: DEFAULT_FEEDBACK_WEIGHTS.applied, kind: 'applied', alsoFavorite: Boolean(byId.has(String(a.id)) || a.favorite) })
  }
  return { favoritesCount: favorites.length, appliedCount: applied.length, seeds: [...byId.values()] }
}

export function buildInterestCentroid(weightedVectors = []) {
  const valid = weightedVectors.filter(x => x && Array.isArray(x.vector) && x.vector.length)
  if (!valid.length) return null
  const dim = valid[0].vector.length
  const acc = new Array(dim).fill(0)
  for (const item of valid) {
    const w = Number.isFinite(Number(item.weight)) && Number(item.weight) > 0 ? Number(item.weight) : 1
    for (let i = 0; i < Math.min(dim, item.vector.length); i++) acc[i] += (Number(item.vector[i]) || 0) * w
  }
  return l2Normalize(acc)
}

export function meanVectors(vectors = []) {
  const valid = vectors.filter(v => Array.isArray(v) && v.length)
  if (!valid.length) return null
  const dim = valid[0].length
  const acc = new Array(dim).fill(0)
  for (const v of valid) for (let i = 0; i < Math.min(dim, v.length); i++) acc[i] += Number(v[i]) || 0
  return l2Normalize(acc)
}

export function blendQueryVector(queryVec, interestVec, interestWeight = 0.3) {
  if (!queryVec || !interestVec) return queryVec || interestVec || null
  const w = Math.min(0.6, Math.max(0, Number(interestWeight) || 0))
  const dim = Math.min(queryVec.length, interestVec.length)
  const out = new Array(dim)
  for (let i = 0; i < dim; i++) out[i] = (1 - w) * (Number(queryVec[i]) || 0) + w * (Number(interestVec[i]) || 0)
  return l2Normalize(out)
}

export function scoreJobCandidates({ jobs = [], vectorsById, queryVec, excludeIds = new Set(), seeds = [], limit = 30, reasonPrefix = '向量推荐' } = {}) {
  if (!queryVec || !vectorsById) return { totalScored: 0, items: [] }
  const scored = []
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job || excludeIds.has(job.id)) continue
    const v = vectorsById.get(job.id)
    if (!v) continue
    scored.push({ job, similarity: cosineSimilarity(v, queryVec) })
  }
  scored.sort((a, b) => b.similarity - a.similarity || Number(b.job.lastSeenTime || 0) - Number(a.job.lastSeenTime || 0))
  const cap = Math.max(0, Math.min(500, Math.trunc(Number(limit) || 30)))
  const top = scored.slice(0, cap).map(item => {
    const v = vectorsById.get(item.job.id)
    let bestSeed = null, bestSeedSim = -2
    for (const s of Array.isArray(seeds) ? seeds : []) {
      const sv = vectorsById.get(s.job?.id)
      if (!sv) continue
      const ss = cosineSimilarity(v, sv)
      if (ss > bestSeedSim) { bestSeedSim = ss; bestSeed = s }
    }
    // Map cosine ~0.2..0.9 onto 0..100 so near-duplicate scores do not all saturate at 100
    const recScore = Math.round(Math.max(0, Math.min(1, (item.similarity - 0.2) / 0.7)) * 100)
    const kindLabel = bestSeed ? (bestSeed.kind === 'applied' ? '已投递' : bestSeed.kind === 'favorite' ? '已收藏' : '参考岗位') : ''
    const reasonText = bestSeed
      ? `${reasonPrefix} · 与${kindLabel}「${String(bestSeed.job.title || '').slice(0, 30)}」相近`
      : `${reasonPrefix} · 向量相似度 ${item.similarity.toFixed(2)}`
    return {
      job: item.job,
      recScore,
      similarity: Number(item.similarity.toFixed(4)),
      reasonText,
      nearestSeedTitle: bestSeed ? String(bestSeed.job.title || '') : '',
    }
  })
  return { totalScored: scored.length, items: top }
}

export function createJobRecommender({ localAi, maxCache = 4000 } = {}) {
  if (!localAi || typeof localAi.embedTexts !== 'function') throw new Error('createJobRecommender requires localAi.embedTexts')
  const vecCache = new Map()

  function cacheSet(key, vec) {
    if (vecCache.size >= maxCache) {
      const oldest = vecCache.keys().next().value
      vecCache.delete(oldest)
    }
    vecCache.set(key, vec)
  }

  function keyOf(job) {
    return `${job.id}:${job.contentHash || job.updateTime || ''}`
  }

  async function embedJobs(jobs, settings = {}) {
    const uniq = []
    const seen = new Set()
    for (const j of jobs || []) {
      if (!j || !j.id || seen.has(j.id)) continue
      seen.add(j.id)
      uniq.push(j)
    }
    const out = new Map()
    const missJobs = []
    for (const j of uniq) {
      const k = keyOf(j)
      const hit = vecCache.get(k)
      if (hit) out.set(j.id, hit)
      else missJobs.push(j)
    }
    let computed = 0
    for (let start = 0; start < missJobs.length; start += 24) {
      const batch = missJobs.slice(start, start + 24)
      const vectors = await localAi.embedTexts(batch.map(buildJobEmbedText), settings)
      for (let i = 0; i < batch.length; i++) {
        const v = vectors[i]
        if (!Array.isArray(v)) continue
        cacheSet(keyOf(batch[i]), v)
        out.set(batch[i].id, v)
        computed++
      }
    }
    return { vectors: out, computed, cacheHits: uniq.length - missJobs.length }
  }

  async function interestRecommend({ jobs = [], limit = 30, includeSeen = false, settings = {} } = {}) {
    const fb = selectFeedbackSeeds(jobs)
    const meta = { favoritesCount: fb.favoritesCount, appliedCount: fb.appliedCount, model: settings.embedModel || 'qwen3-embedding:0.6b' }
    if (!fb.seeds.length) {
      return {
        ok: false,
        reason: 'no_feedback',
        ...meta,
        totalScored: 0,
        computed: 0,
        cacheHits: 0,
        items: [],
        message: '尚无收藏或历史投递记录：先在岗位卡片点星标收藏，或把登记阶段改为「已投递」，再生成向量推荐',
      }
    }
    const seedIds = new Set(fb.seeds.map(s => String(s.job.id)))
    const candidates = (Array.isArray(jobs) ? jobs : []).filter(j => {
      if (!j || j.status === 'archived' || seedIds.has(String(j.id))) return false
      if (includeSeen) return true
      return j.status === 'new' && !j.favorite && !isAppliedHistory(j)
    })
    const seedJobs = fb.seeds.map(s => s.job)
    const emb = await embedJobs([...seedJobs, ...candidates], settings)
    const centroid = buildInterestCentroid(fb.seeds.map(s => ({ vector: emb.vectors.get(s.job.id), weight: s.weight })))
    const scored = scoreJobCandidates({ jobs: candidates, vectorsById: emb.vectors, queryVec: centroid, excludeIds: seedIds, seeds: fb.seeds, limit, reasonPrefix: '兴趣推荐' })
    return { ok: true, ...meta, totalScored: scored.totalScored, computed: emb.computed, cacheHits: emb.cacheHits, items: scored.items }
  }

  async function searchSimilar({ jobs = [], seedJobIds = [], queryText = '', personalized = true, limit = 30, settings = {} } = {}) {
    const list = Array.isArray(jobs) ? jobs : []
    const jobById = new Map(list.map(j => [String(j.id), j]))
    const cleanSeedIds = [...new Set((Array.isArray(seedJobIds) ? seedJobIds : []).map(String))].filter(id => jobById.has(id)).slice(0, 10)
    const cleanQuery = String(queryText || '').trim().slice(0, 300)
    if (!cleanSeedIds.length && !cleanQuery) {
      return { ok: false, reason: 'empty_query', items: [], totalScored: 0, computed: 0, cacheHits: 0, message: '请输入搜索文本，或指定一个参考岗位进行相似搜索' }
    }
    const seedJobs = cleanSeedIds.map(id => jobById.get(id))
    const seedEmb = seedJobs.length ? await embedJobs(seedJobs, settings) : { vectors: new Map(), computed: 0, cacheHits: 0 }
    let computed = seedEmb.computed, cacheHits = seedEmb.cacheHits

    let baseVec = null
    if (cleanQuery) {
      const [qv] = await localAi.embedTexts([cleanQuery], settings)
      computed += 1
      const seedVecs = seedJobs.map(j => seedEmb.vectors.get(j.id)).filter(Boolean)
      baseVec = seedVecs.length ? meanVectors([qv, ...seedVecs]) : qv
    } else {
      baseVec = meanVectors(seedJobs.map(j => seedEmb.vectors.get(j.id)).filter(Boolean))
    }

    const fb = selectFeedbackSeeds(list)
    let queryVec = baseVec
    let personalizedUsed = false
    if (personalized && fb.seeds.length) {
      const intEmb = await embedJobs(fb.seeds.map(s => s.job), settings)
      computed += intEmb.computed
      cacheHits += intEmb.cacheHits
      const interestVec = buildInterestCentroid(fb.seeds.map(s => ({ vector: intEmb.vectors.get(s.job.id), weight: s.weight })))
      if (interestVec && queryVec) { queryVec = blendQueryVector(queryVec, interestVec, 0.3); personalizedUsed = true }
    }

    const excludeIds = new Set(cleanSeedIds)
    const candidates = list.filter(j => j && j.status !== 'archived' && !excludeIds.has(j.id))
    const emb = await embedJobs(candidates, settings)
    computed += emb.computed
    cacheHits += emb.cacheHits
    const reasonPrefix = cleanQuery ? (personalizedUsed ? '语义搜索+兴趣加权' : '语义搜索') : '以岗搜岗'
    const scored = scoreJobCandidates({
      jobs: candidates,
      vectorsById: emb.vectors,
      queryVec,
      excludeIds,
      seeds: cleanSeedIds.length ? seedJobs.map(j => ({ job: j, kind: 'reference' })) : [],
      limit,
      reasonPrefix,
    })
    return {
      ok: true,
      personalizedUsed,
      favoritesCount: fb.favoritesCount,
      appliedCount: fb.appliedCount,
      totalScored: scored.totalScored,
      computed,
      cacheHits,
      model: settings.embedModel || 'qwen3-embedding:0.6b',
      items: scored.items,
    }
  }

  return { interestRecommend, searchSimilar, embedJobs, _cacheSize: () => vecCache.size }
}
