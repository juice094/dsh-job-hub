import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCandidateLevelMap, extractJdRequirements, buildProficiencyMatch } from '../lib/skill-level.js'
import { decorateJob } from '../lib/rank.js'
import { mergeCityTable } from '../lib/city-cost.js'

const SAMPLE_SKILLS_DETAIL = [
  '1. 熟练使用 Java 进行后端开发，具备集合、并发、IO 与 JVM 基础。',
  '4. 熟练使用 Spring AI 2.0 进行 Agent 应用开发，能运用 RAG 与 Ollama 集成。',
  '5. 熟悉 Cordis 插件化框架。',
  '12. 熟悉 Python 工具开发，能运用 MCP SDK；了解 LangChain 核心组件。',
].join('\n')

test('candidate level map extracts 熟练/熟悉/了解 scopes and keeps Java vs JavaScript separate', () => {
  const m = buildCandidateLevelMap(SAMPLE_SKILLS_DETAIL, ['TypeScript'])
  assert.equal(m.Java.level, 3)
  assert.equal(m['Spring AI'].level, 3)
  assert.equal(m.Cordis.level, 2)
  assert.equal(m.Python.level, 2)
  assert.equal(m.LangChain.level, 1, '了解 LangChain must override inherited line level')
  assert.equal(m.LangChain.label, '了解')
  assert.equal(m.TypeScript.level, 2, 'flat skills without prose default to 熟悉')

  const m2 = buildCandidateLevelMap('了解 JavaScript 基础。', [])
  assert.equal(m2.JavaScript.level, 1)
  assert.equal(m2.Java, undefined, 'Java must not match inside JavaScript')
})

test('extractJdRequirements parses 精通/熟练/熟悉/了解 scopes, longest overlap and strictest max', () => {
  const jd = '1. 精通 Java、Spring Boot；2. 熟悉 MySQL、Redis 与 Docker Compose；3. 了解 Kubernetes，掌握 Linux。\n岗位职责：开发 Python 服务，了解 Redis。'
  const reqs = extractJdRequirements(jd, 'AI Agent Java开发工程师')
  const by = Object.fromEntries(reqs.map(r => [r.name, r]))
  assert.equal(by.Java.level, 4)
  assert.equal(by['Spring Boot'].level, 4)
  assert.equal(by.Spring, undefined, 'Spring must not double-count inside Spring Boot')
  assert.equal(by.MySQL.level, 2)
  assert.equal(by.Redis.level, 2, 'strictest level 2 (熟悉) beats 了解 (1) for Redis')
  assert.equal(by.Kubernetes.level, 1)
  assert.equal(by.Linux.level, 3, '掌握 maps to 熟练 level 3')
  assert.equal(by.Python.level, 2)
  assert.equal(by.Python.explicit, false)
  assert.equal(by.Java.inTitle, true)
})

test('buildProficiencyMatch distinguishes 达标/差一档/偏低/未掌握 and weights tech score in decorateJob', () => {
  const cand = buildCandidateLevelMap('1. 熟练使用 MySQL。2. 熟悉 Java。', [])
  const job = {
    id: 'pm1', title: 'Java工程师', city: '上海', salary: '15-25K', score: 50, tech: ['Java', 'MySQL'],
    jdText: '任职要求：精通 Java（4），熟练 MySQL（3），熟悉 Docker（2），了解 Rust（1）。',
  }
  const pm = buildProficiencyMatch(job, cand)
  const by = Object.fromEntries(pm.items.map(i => [i.name, i]))
  assert.equal(by.Java.state, 'low', 'self 熟悉(2) vs JD 精通(4) is 2 levels gap => low')
  const partialOnly = buildProficiencyMatch(job, buildCandidateLevelMap('1. 熟练使用 Java。', []))
  assert.equal(partialOnly.items.find(i => i.name === 'Java').state, 'partial', 'self 熟练(3) vs JD 精通(4) is 1 level gap => partial')
  assert.equal(by.MySQL.state, 'hit', 'self 熟练(3) >= JD 熟练(3)')
  assert.equal(by.Docker.state, 'missing')
  assert.ok(pm.proficiencyRate !== null && pm.proficiencyRate < 50)

  const cand2 = buildCandidateLevelMap('1. 精通 Java。2. 熟练使用 MySQL 与 Docker，了解 Rust。', [])
  const good = buildProficiencyMatch(job, cand2)
  assert.ok(good.proficiencyRate > pm.proficiencyRate, 'higher proficiency fit yields higher weighted rate')

  const decorated = decorateJob(job, { cityTable: mergeCityTable(), userSkills: ['Java', 'MySQL'], userSkillLevels: cand2 })
  assert.ok(decorated.skillMatch && decorated.rank.proficiencyRate !== null)
  const legacy = decorateJob(job, { cityTable: mergeCityTable(), userSkills: ['Java'] })
  assert.equal(legacy.skillMatch, null, 'legacy mode without userSkillLevels unchanged')
})
