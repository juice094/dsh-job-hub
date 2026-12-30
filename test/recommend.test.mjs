import test from 'node:test'
import assert from 'node:assert/strict'
import {
  selectFeedbackSeeds, buildInterestCentroid, blendQueryVector, cosineSimilarity, scoreJobCandidates,
  createJobRecommender, DEFAULT_FEEDBACK_WEIGHTS,
} from '../lib/recommend.js'
import { createJobStore } from '../store/db.js'
import { createHubApi, createHttpHandler } from '../lib/api.js'

// Deterministic fake embedTexts: maps text keywords onto orthogonal-ish axes
function makeFakeLocalAi() {
  const calls = []
  return {
    calls,
    async embedTexts(texts) {
      calls.push(texts.length)
      return texts.map(t => {
        if (/Python.*Agent|Agent.*Python|智能体/i.test(t)) return [1, 0.05, 0, 0]
        if (/Java.*Spring|Spring.*Java|Java/.test(t) && !/Python/.test(t)) return [0, 1, 0.05, 0]
        if (/护士|护理|医药代表/.test(t)) return [0, 0, 1, 0.05]
        return [0.4, 0.4, 0.4, 0.4]
      })
    },
  }
}

test('selectFeedbackSeeds weights favorites 1 and applied history 2 without double counting', () => {
  const jobs = [
    { id: 'f1', favorite: true, trackStatus: '' },
    { id: 'a1', favorite: false, trackStatus: 'applied' },
    { id: 'b1', favorite: true, trackStatus: 'interview' },
    { id: 'r1', favorite: false, trackStatus: 'rejected' },
    { id: 'n1', favorite: false, trackStatus: '' },
  ]
  const fb = selectFeedbackSeeds(jobs)
  assert.equal(fb.favoritesCount, 2)
  assert.equal(fb.appliedCount, 2)
  assert.equal(fb.seeds.length, 3, 'favorited+interview job deduped into one seed')
  const bSeed = fb.seeds.find(s => s.job.id === 'b1')
  assert.equal(bSeed.weight, DEFAULT_FEEDBACK_WEIGHTS.applied)
  assert.equal(bSeed.kind, 'applied')
  assert.equal(bSeed.alsoFavorite, true)

  const c = buildInterestCentroid([
    { vector: [1, 0], weight: 1 },
    { vector: [0, 1], weight: 2 },
  ])
  assert.ok(c[1] > c[0], 'higher weight seed pulls centroid')
  assert.ok(Math.abs(Math.hypot(...c) - 1) < 1e-9)
  const blended = blendQueryVector([1, 0], [0, 1], 0.5)
  assert.ok(Math.abs(blended[0] - blended[1]) < 1e-9)
})

test('interestRecommend ranks Python/Agent above Java/nursing, excludes seeds/archived and caches vectors', async () => {
  const jobs = [
    { id: 'seed1', title: 'Python Agent 开发实习生', company: 'A', tags: ['Python'], jdText: 'Python Agent 智能体开发', favorite: true, trackStatus: '', status: 'new', contentHash: 'h1' },
    { id: 'c1', title: 'Python 智能体开发工程师', company: 'B', tags: ['Python'], jdText: 'Python Agent 开发', favorite: false, trackStatus: '', status: 'new', contentHash: 'h2' },
    { id: 'c2', title: 'Java Spring 工程师', company: 'C', tags: ['Java'], jdText: 'Java Spring 后端', favorite: false, trackStatus: '', status: 'new', contentHash: 'h3' },
    { id: 'c3', title: '护士 / 医药代表', company: 'D', tags: [], jdText: '护理岗位', favorite: false, trackStatus: '', status: 'new', contentHash: 'h4' },
    { id: 'arch', title: 'Python Agent 旧岗已归档', company: 'E', tags: [], jdText: 'Python Agent', favorite: false, trackStatus: '', status: 'archived', contentHash: 'h5' },
  ]
  const ai = makeFakeLocalAi()
  const rec = createJobRecommender({ localAi: ai })
  const r1 = await rec.interestRecommend({ jobs, settings: { embedModel: 'fake-embed' } })
  assert.equal(r1.ok, true)
  assert.equal(r1.items.length, 3, 'seeds themselves and archived excluded')
  assert.equal(r1.items[0].job.id, 'c1')
  assert.ok(r1.items[0].recScore > 90)
  assert.ok(r1.items[0].reasonText.includes('已收藏'))
  assert.ok(r1.computed >= 4)
  assert.equal(r1.items.some(x => x.job.id === 'arch'), false)

  // Second run: all vectors cached -> zero new embed jobs computed, same ranking
  const r2 = await rec.interestRecommend({ jobs, settings: { embedModel: 'fake-embed' } })
  assert.equal(r2.computed, 0)
  assert.equal(r2.items[0].job.id, 'c1')
})

test('interestRecommend without favorites/applications returns no_feedback without calling Ollama', async () => {
  const ai = makeFakeLocalAi()
  const rec = createJobRecommender({ localAi: ai })
  const r = await rec.interestRecommend({ jobs: [{ id: '1', title: '普通岗', favorite: false, trackStatus: '', status: 'new' }] })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'no_feedback')
  assert.equal(ai.calls.length, 0)
})

test('searchSimilar supports text query with optional interest weighting and seed-job similarity search', async () => {
  const jobs = [
    { id: 's', title: 'Python Agent 实习', company: 'A', jdText: 'Python Agent', favorite: true, trackStatus: '', status: 'new', contentHash: 's1' },
    { id: 'x', title: 'Python Agent 工程师', company: 'B', jdText: 'Python Agent 智能体', favorite: false, trackStatus: '', status: 'new', contentHash: 'x1' },
    { id: 'y', title: 'Java Spring 开发', company: 'C', jdText: 'Java Spring', favorite: false, trackStatus: '', status: 'new', contentHash: 'y1' },
  ]
  const ai = makeFakeLocalAi()
  const rec = createJobRecommender({ localAi: ai })
  const textRes = await rec.searchSimilar({ jobs, queryText: 'Python Agent 智能体', personalized: true })
  assert.equal(textRes.ok, true)
  assert.equal(textRes.personalizedUsed, true)
  assert.ok(['s', 'x'].includes(textRes.items[0].job.id))
  assert.ok(textRes.items.findIndex(i => i.job.id === 'x') < textRes.items.findIndex(i => i.job.id === 'y'))
  const simRes = await rec.searchSimilar({ jobs, seedJobIds: ['s'], personalized: false })
  assert.equal(simRes.ok, true)
  assert.equal(simRes.personalizedUsed, false)
  assert.equal(simRes.items[0].job.id, 'x')
  assert.equal(simRes.items.some(i => i.job.id === 's'), false, 'seed job excluded from its own similarity search')
  const empty = await rec.searchSimilar({ jobs })
  assert.equal(empty.reason, 'empty_query')
})

test('HTTP GET /recommend/interest and POST /recommend/search work via handler with decorated jobs', async () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    store.upsertJobs([
      { platform: '51job', externalId: '1', title: 'Python Agent 实习', company: 'A', city: '上海', salary: '200元/天', jdText: 'Python Agent 智能体开发' },
      { platform: '51job', externalId: '2', title: 'Python Agent 工程师', company: 'B', city: '上海', salary: '15-20K', jdText: 'Python Agent 智能体' },
    ], { profile: {} })
    const [s1] = store.listJobs({ status: 'new' }).filter(j => j.externalId === '1')
    store.setFavorite(s1.id, true)
    const api = createHubApi({ store, collector: { listSources: () => [], listMonitors: () => [], platformCatalog: [] }, executor: { getStatus: () => ({ dryRun: true }) } })
    const ai = makeFakeLocalAi()
    api.localAi.embedTexts = ai.embedTexts // recommender shares localAi reference

    const handler = createHttpHandler({ api, store, collector: {}, executor: { getStatus: () => ({ dryRun: true }) }, connection: { requestRejection: () => null } })
    const fakeRes = () => ({ code: 0, body: '', writeHead(c) { this.code = c }, end(b) { this.body = b || '' } })
    const getRes = fakeRes()
    await handler({ method: 'GET', url: '/api/dsh-job-hub/recommend/interest?limit=5', headers: {} }, getRes)
    assert.equal(getRes.code, 200)
    const getData = JSON.parse(getRes.body).data
    assert.equal(getData.ok, true)
    assert.equal(getData.items[0].id !== s1.id, true, 'decorated job flattened with id and recScore')
    assert.ok(typeof getData.items[0].recScore === 'number')
    assert.ok(getData.items[0].rank && getData.items[0].economics)

    const body = JSON.stringify({ queryText: 'Python Agent', personalized: true, limit: 5 })
    const postReq = { method: 'POST', url: '/api/dsh-job-hub/recommend/search', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }, async *[Symbol.asyncIterator]() { yield Buffer.from(body) } }
    const postRes = fakeRes()
    await handler(postReq, postRes)
    assert.equal(postRes.code, 200)
    assert.equal(JSON.parse(postRes.body).data.ok, true)
  } finally { store.close() }
})
