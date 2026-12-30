import React, { useState } from 'react'
import { apiFetch, TRACK_LABEL, platformLabel } from '../api.js'
import { jobSalaryText } from '../job-filters.js'
import { Icon } from '../icons.jsx'

const APPLIED_VALUES = new Set(['applied', 'test', 'interview', 'offer'])

function useSessionPref(key, initialValue) {
  const [v, setV] = useState(() => {
    try {
      const raw = window.sessionStorage.getItem(`jhub.rec.${key}`)
      if (raw !== null) return JSON.parse(raw)
    } catch { /* ignore */ }
    return initialValue
  })
  const update = (next) => {
    setV(prev => {
      const val = typeof next === 'function' ? next(prev) : next
      try { window.sessionStorage.setItem(`jhub.rec.${key}`, JSON.stringify(val)) } catch { /* ignore */ }
      return val
    })
  }
  return [v, update]
}

function RecJobCard({ item, onFav, onApplied, onSimilar, onOpenJob, disabled }) {
  const job = item
  const recScore = Math.round(Number(job.recScore ?? 0))
  const isApplied = APPLIED_VALUES.has(job.trackStatus)
  return (
    <div className="jhub-subcard" style={{ marginTop: 8 }}>
      <div className="jhub-row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="jhub-row" style={{ gap: 6 }}>
            <span className="jhub-badge">{platformLabel(job.platform)}</span>
            {job.url
              ? <a href={job.url} target="_blank" rel="noopener noreferrer" className="jhub-link" style={{ fontWeight: 600 }}><strong>{job.title}</strong> ↗</a>
              : <strong>{job.title}</strong>}
          </div>
          <div className="jhub-muted jhub-ellipsis" style={{ marginTop: 4 }}>
            {job.company || '-'} · {job.city || '-'} · <span className="jhub-salary">{jobSalaryText(job) || '-'}</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
          <button type="button" className="jhub-btn jhub-iconbtn" data-active={job.favorite} title={job.favorite ? '取消收藏' : '收藏'} disabled={disabled} onClick={() => onFav(job)}>
            <Icon name={job.favorite ? 'starFill' : 'star'} size={15} />
          </button>
          <button type="button" className="jhub-btn" onClick={() => onOpenJob?.(job.id)}>工作台详情</button>
          <button type="button" className="jhub-btn" disabled={disabled} onClick={() => onSimilar(job.id)}>找相似</button>
          <button type="button" className="jhub-btn" disabled={disabled || isApplied} onClick={() => onApplied(job)}>{isApplied ? '已投递' : '标为已投递'}</button>
        </div>
      </div>
      <div className="jhub-row" style={{ gap: 12, marginTop: 8 }}>
        <div style={{ width: 140, flex: 'none' }} title={`推荐分 ${job.recScore} / 100`}>
          <div className="jhub-row" style={{ justifyContent: 'space-between', fontSize: 11.5 }}>
            <span className="jhub-muted">推荐分</span><strong className="jhub-salary">{job.recScore}</strong>
          </div>
          <span className="jhub-scoreTrack" style={{ maxWidth: 'none', marginTop: 3 }}><span className="jhub-scoreFill" style={{ width: `${Math.min(100, Math.max(0, recScore))}%` }} /></span>
        </div>
        <div className="jhub-muted jhub-ellipsis" style={{ flex: 1, fontSize: 11.5 }} title={job.reasonText}>
          {job.reasonText}
        </div>
      </div>
      <div className="jhub-tertiary" style={{ marginTop: 5 }}>
        余弦 {Number(job.similarity || 0).toFixed(3)} · 粗筛 {job.score} · 综合排名 {job.rank?.overall ?? '-'} · 月结余参考 {job.economics?.surplusK ?? '-'}k
        {(job.trackStatus || job.favorite) && <span> · {job.favorite ? '已收藏' : ''}{job.trackStatus ? ` ${TRACK_LABEL[job.trackStatus] || job.trackStatus}` : ''}</span>}
      </div>
    </div>
  )
}

export function RecommendHub({ data, selectedId, reloadState, onOpenJob }) {
  const jobs = data.jobs || []
  const favCount = jobs.filter(j => j.favorite).length
  const appliedCount = jobs.filter(j => APPLIED_VALUES.has(j.trackStatus)).length
  const selectedJob = jobs.find(j => j.id === selectedId)

  const [loading, setLoading] = useState('')
  const [error, setError] = useState('')
  const [includeSeen, setIncludeSeen] = useSessionPref('includeSeen', false)
  const [interest, setInterest] = useState(null)
  const [query, setQuery] = useSessionPref('query', '')
  const [personalized, setPersonalized] = useSessionPref('personalized', true)
  const [searchResult, setSearchResult] = useState(null)

  const genInterest = async () => {
    setLoading('interest'); setError('')
    try {
      const res = await apiFetch(`/recommend/interest?limit=30${includeSeen ? '&includeSeen=1' : ''}`, { timeoutMs: 120000 })
      setInterest(res)
    } catch (e) {
      setError(String(e.message || e))
    } finally { setLoading('') }
  }

  const doSearch = async ({ text, seedIds } = {}) => {
    const q = text !== undefined ? text : query
    const ids = seedIds || []
    if (!ids.length && !String(q || '').trim()) { setError('请先输入搜索文本，或点击某岗位的「找相似」'); return }
    setLoading('search'); setError('')
    try {
      const res = await apiFetch('/recommend/search', {
        method: 'POST',
        body: { queryText: q, seedJobIds: ids, personalized, limit: 30 },
        timeoutMs: 120000,
      })
      setSearchResult(res)
    } catch (e) {
      setError(String(e.message || e))
    } finally { setLoading('') }
  }

  const patchLists = updater => {
    setInterest(s => (s ? { ...s, items: updater(s.items || []) } : s))
    setSearchResult(s => (s ? { ...s, items: updater(s.items || []) } : s))
  }

  const toggleFav = async job => {
    setError('')
    try {
      const next = !job.favorite
      await apiFetch('/jobs/favorite', { method: 'POST', body: { jobId: job.id, favorite: next } })
      patchLists(list => list.map(x => x.id === job.id ? { ...x, favorite: next } : x))
      if (reloadState) await reloadState()
    } catch (e) { setError(String(e.message || e)) }
  }

  const markApplied = async job => {
    setError('')
    try {
      await apiFetch('/jobs/track', { method: 'POST', body: { jobId: job.id, trackStatus: 'applied' } })
      patchLists(list => list.filter(x => x.id !== job.id || searchResult?.items?.some(s => s.id === x.id)).map(x => x.id === job.id ? { ...x, trackStatus: 'applied' } : x))
      if (reloadState) await reloadState()
    } catch (e) { setError(String(e.message || e)) }
  }

  const renderResult = (r) => {
    if (!r) return null
    if (!r.ok && r.reason === 'no_feedback') {
      return <div className="jhub-banner" style={{ marginTop: 8 }}>{r.message}</div>
    }
    return (
      <div style={{ marginTop: 8 }}>
        <div className="jhub-muted">
          兴趣种子：收藏 {r.favoritesCount} · 历史投递 {r.appliedCount}
          {r.personalizedUsed !== undefined && <span> · {r.personalizedUsed ? '已叠加兴趣向量 0.3 加权' : '纯查询向量'}</span>}
          {' · '}参与打分 {r.totalScored} · 本次新算向量 {r.computed} / 缓存命中 {r.cacheHits}（模型 {r.model}）
        </div>
        {(r.items || []).length === 0 && <div className="jhub-muted" style={{ marginTop: 8 }}>没有符合条件的候选岗位（可勾选「包含已收藏/已投递对比」放宽候选池）。</div>}
        {(r.items || []).map(item => (
          <RecJobCard
            key={item.id}
            item={item}
            disabled={Boolean(loading)}
            onFav={toggleFav}
            onApplied={markApplied}
            onSimilar={id => { setQuery(''); doSearch({ text: '', seedIds: [id] }) }}
            onOpenJob={onOpenJob}
          />
        ))}
      </div>
    )
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        {error && <div className="jhub-banner" style={{ marginBottom: 10, borderLeftColor: 'var(--dsw-alias-state-error-primary, #ef4444)' }}><span className="jhub-err">{error}</span></div>}

        <div className="jhub-card">
          <div className="jhub-row">
            <strong>本地向量推荐（基于收藏 + 历史投递）</strong>
            <span className="jhub-badge">收藏 {favCount} · 历史投递 {appliedCount}</span>
            <span className="jhub-spacer" />
            <label className="jhub-check" title="默认只推荐未收藏且未投递的活跃新岗">
              <input type="checkbox" checked={includeSeen} onChange={e => setIncludeSeen(e.target.checked)} /> 包含已收藏/已投递对比
            </label>
            <button className="jhub-btn jhub-btn-primary" disabled={Boolean(loading)} onClick={genInterest}>
              {loading === 'interest' ? '本地 Ollama 正在计算向量…' : '生成兴趣向量推荐'}
            </button>
          </div>
          <div className="jhub-muted" style={{ marginTop: 6 }}>
            算法口径：收藏岗位权重 1.0、历史投递（已投递/笔试/面试/Offer）权重 2.0，取岗位嵌入向量的加权质心，对库内候选岗位算余弦相似度（映射为 0–100 推荐分）。向量缓存在内存，重复推荐不再重算；全部文本只发本机回环 Ollama。
          </div>
          {!interest && !loading && (
            <div className="jhub-emptyCard">
              <div style={{ fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginBottom: 4 }}>尚未生成兴趣推荐</div>
              <div>{favCount > 0 ? `当前已有 ${favCount} 个收藏岗位作为兴趣种子，点右上角「生成兴趣向量推荐」即可在本地计算相似岗位。` : '先在「岗位工作台」给感兴趣的岗位点星标收藏（或把岗位标为已投递），再来生成个性化推荐。'}</div>
            </div>
          )}
          {renderResult(interest)}
        </div>

        <div className="jhub-card" style={{ marginTop: 12 }}>
          <div className="jhub-row">
            <strong>岗位向量搜索</strong>
            <span className="jhub-muted">支持自然语言搜索，或以某个岗位为种子搜相似岗位</span>
          </div>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <input className="jhub-input" style={{ flex: 1, minWidth: 220 }} placeholder="输入搜索需求，如：Python Agent RAG 实习 / 远程 TypeScript 工具开发（Enter 搜索）…" value={query} onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && query.trim() && !loading) doSearch({ text: query, seedIds: [] }) }} />
            <button className="jhub-btn jhub-btn-primary" disabled={Boolean(loading) || !query.trim()} onClick={() => doSearch({ text: query, seedIds: [] })}>语义搜索</button>
          </div>
          <div className="jhub-row" style={{ marginTop: 6 }}>
            <label className="jhub-check">
              <input type="checkbox" checked={personalized} onChange={e => setPersonalized(e.target.checked)} /> 叠加收藏/投递兴趣向量（0.3 权重）
            </label>
            <button className="jhub-btn" disabled={Boolean(loading) || !selectedJob} title={selectedJob ? selectedJob.title : '请先在工作台点选一个岗位'} onClick={() => doSearch({ text: '', seedIds: [selectedJob.id] })}>
              以选中岗位搜相似{selectedJob ? `：${String(selectedJob.title).slice(0, 14)}` : ''}
            </button>
            {loading === 'search' && <span className="jhub-muted">正在搜索向量库…</span>}
          </div>
          {renderResult(searchResult)}
        </div>
      </div>
    </div>
  )
}
