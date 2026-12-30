import React, { useMemo, useState, useDeferredValue, useEffect, useRef } from 'react'
import { apiFetch, TRACK_LABEL, SAMPLE_TEXT, platformLabel } from '../api.js'
import { Icon } from '../icons.jsx'
import { jobMatchesPanelFilters, jobMatchesTrackFilter, jobSearchHaystack, jobSalaryText, buildActiveFilterChips, MORE_FILTER_CHIP_KEYS, EXPERIENCE_RULES, HOT5_CITY_TEXT } from '../job-filters.js'
import { JobDetail, DeadlineText } from './JobDetail.jsx'
const SESSION_PREFIX = 'jhub.ws.v1.'
const PAGE_SIZE = 80

function useSessionState(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const raw = window.sessionStorage.getItem(SESSION_PREFIX + key)
      if (raw !== null) return JSON.parse(raw)
    } catch { /* ignore storage errors */ }
    return initialValue
  })
  useEffect(() => {
    try { window.sessionStorage.setItem(SESSION_PREFIX + key, JSON.stringify(value)) } catch { /* ignore storage errors */ }
  }, [key, value])
  return [value, setValue]
}

function isTypingTarget(t) {
  if (!t) return false
  const tag = t.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(t.isContentEditable)
}
const FILTER_DEFAULTS = {
  favOnly: false, trackFilter: 'all', platformFilter: '', cityFilter: '',
  experienceRule: '', degreeFilter: '', maxPublishDays: '', activeHrOnly: false, hasFullJd: false, showArchived: false,
}

export function Workspace({ data, runAction, busy, selectedId, setSelectedId, compareIds, toggleCompare, openCompareView, openInboxView, openInboxThread, reloadState, notify }) {
  const [search, setSearch] = useSessionState('search', '')
  const deferredSearch = useDeferredValue(search)
  const [enriching, setEnriching] = useState('')
  const [favOnly, setFavOnly] = useSessionState('favOnly', FILTER_DEFAULTS.favOnly)
  const [trackFilter, setTrackFilter] = useSessionState('trackFilter', FILTER_DEFAULTS.trackFilter)
  const [sortBy, setSortBy] = useSessionState('sortBy', 'rank')
  const [platformFilter, setPlatformFilter] = useSessionState('platformFilter', FILTER_DEFAULTS.platformFilter)
  const [cityFilter, setCityFilter] = useSessionState('cityFilter', FILTER_DEFAULTS.cityFilter)
  const [experienceRule, setExperienceRule] = useSessionState('experienceRule', FILTER_DEFAULTS.experienceRule)
  const [degreeFilter, setDegreeFilter] = useSessionState('degreeFilter', FILTER_DEFAULTS.degreeFilter)
  const [maxPublishDays, setMaxPublishDays] = useSessionState('maxPublishDays', FILTER_DEFAULTS.maxPublishDays)
  const [activeHrOnly, setActiveHrOnly] = useSessionState('activeHrOnly', FILTER_DEFAULTS.activeHrOnly)
  const [hasFullJd, setHasFullJd] = useSessionState('hasFullJd', FILTER_DEFAULTS.hasFullJd)
  const [showArchived, setShowArchived] = useSessionState('showArchived', FILTER_DEFAULTS.showArchived)
  const [moreOpen, setMoreOpen] = useSessionState('moreOpen', false)
  const [listHidden, setListHidden] = useState(false)
  const [showPaste, setShowPaste] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [pastePlatform, setPastePlatform] = useState('paste')
  const [importMode, setImportMode] = useState('text')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const searchRef = useRef(null)

  // Non-blocking JD enrichment: runs with its own local state so the panel stays interactive during the 5–60s wait.
  const runEnrichBatch = async (jobIds) => {
    const ids = [...new Set((Array.isArray(jobIds) ? jobIds : []).map(String).filter(Boolean))].slice(0, 5)
    if (!ids.length || enriching) return
    setEnriching(`${ids.length} 条岗位详情补全中`)
    try {
      const res = await apiFetch('/jobs/enrich-detail', { method: 'POST', body: { jobIds: ids }, timeoutMs: 120000 })
      if (reloadState) await reloadState()
      const results = res.results || []
      const okOnes = results.filter(r => r.ok)
      if (okOnes.length === 1 && ids.length === 1) {
        const r0 = okOnes[0]
        notify?.(`补全成功：JD ${r0.jdLen} 字 · 经验 ${r0.workYear || '-'} · 学历 ${r0.degree || '-'}（已重算技术词与粗筛分）`, 'ok')
      } else {
        notify?.(`本批详情补全完成：成功 ${res.succeeded ?? okOnes.length}/${ids.length}${res.halted ? '（触发风控已提前停止）' : ''}`, (res.succeeded ?? 0) > 0 ? 'ok' : 'warn')
      }
    } catch (e) {
      notify?.(`详情补全请求失败：${String(e.message || e).slice(0, 120)}`, 'warn')
    } finally {
      setEnriching('')
    }
  }

  const platforms = useMemo(() => [...new Set((data.jobs || []).map(j => j.platform))].sort(), [data.jobs])
  const deferredSearchTrim = deferredSearch.trim().toLowerCase()

  const filtered = useMemo(() => {
    let list = (data.jobs || []).filter(j => {
      if (!showArchived && j.status === 'archived') return false
      if (favOnly && !j.favorite) return false
      if (!jobMatchesTrackFilter(j, trackFilter)) return false
      if (platformFilter && j.platform !== platformFilter) return false
      if (hasFullJd && String(j.jdText || '').length < 200) return false
      if (!jobMatchesPanelFilters(j, { cityFilter, experienceRule, degrees: degreeFilter ? degreeFilter.split(',') : [], maxPublishDays: Number(maxPublishDays) || 0, activeHrOnly })) return false
      if (deferredSearchTrim) {
        return jobSearchHaystack(j).includes(deferredSearchTrim)
      }
      return true
    })
    const sorters = {
      rank: (a, b) => (b.rank?.overall || 0) - (a.rank?.overall || 0),
      score: (a, b) => (b.score || 0) - (a.score || 0),
      annual: (a, b) => ((b.payMax || 0) * (b.months || 12)) - ((a.payMax || 0) * (a.months || 12)),
      surplus: (a, b) => ((b.economics?.surplusK ?? -999) - (a.economics?.surplusK ?? -999)),
      deadline: (a, b) => (a.rank?.daysLeft ?? 99999) - (b.rank?.daysLeft ?? 99999),
      recent: (a, b) => (b.lastSeenTime || 0) - (a.lastSeenTime || 0),
      publish: (a, b) => (b.publishTs || 0) - (a.publishTs || 0),
    }
    list = [...list].sort(sorters[sortBy] || sorters.rank)
    return list
  }, [data.jobs, favOnly, showArchived, trackFilter, platformFilter, cityFilter, experienceRule, degreeFilter, maxPublishDays, activeHrOnly, hasFullJd, deferredSearchTrim, sortBy])

  useEffect(() => { setVisibleCount(PAGE_SIZE) }, [search, favOnly, showArchived, trackFilter, platformFilter, cityFilter, experienceRule, degreeFilter, maxPublishDays, activeHrOnly, hasFullJd, sortBy])

  const filterChips = useMemo(() => buildActiveFilterChips(
    { favOnly, trackFilter, platformFilter, cityFilter, experienceRule, degreeFilter, maxPublishDays, activeHrOnly, hasFullJd, showArchived },
    {
      trackLabel: (v) => (data.trackStatuses || []).find(t => t.value === v)?.label || v,
      platformLabel,
      experienceLabel: (v) => EXPERIENCE_RULES.find(r => r.value === v)?.label || v,
    },
  ), [data.trackStatuses, favOnly, trackFilter, platformFilter, cityFilter, experienceRule, degreeFilter, maxPublishDays, activeHrOnly, hasFullJd, showArchived])
  const moreActiveCount = filterChips.filter(c => MORE_FILTER_CHIP_KEYS.has(c.key)).length

  const clearFilterKey = (key) => {
    if (key === 'favOnly') setFavOnly(false)
    else if (key === 'trackFilter') setTrackFilter('all')
    else if (key === 'platformFilter') setPlatformFilter('')
    else if (key === 'cityFilter') setCityFilter('')
    else if (key === 'experienceRule') setExperienceRule('')
    else if (key === 'degreeFilter') setDegreeFilter('')
    else if (key === 'maxPublishDays') setMaxPublishDays('')
    else if (key === 'activeHrOnly') setActiveHrOnly(false)
    else if (key === 'hasFullJd') setHasFullJd(false)
    else if (key === 'showArchived') setShowArchived(false)
  }
  const resetAllFilters = () => { Object.keys(FILTER_DEFAULTS).forEach(clearFilterKey) }

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/' && !isTypingTarget(e.target)) {
        e.preventDefault()
        searchRef.current?.focus()
        return
      }
      if (isTypingTarget(e.target) || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !filtered.length) return
      e.preventDefault()
      const cur = filtered.findIndex(j => j.id === selectedId)
      const nextIdx = e.key === 'ArrowDown'
        ? (cur < 0 ? 0 : Math.min(filtered.length - 1, cur + 1))
        : (cur < 0 ? filtered.length - 1 : Math.max(0, cur - 1))
      const nextId = filtered[nextIdx].id
      setSelectedId(nextId)
      setVisibleCount(c => Math.max(c, nextIdx + 1))
      requestAnimationFrame(() => {
        document.querySelector(`.jhub-item[data-job-id="${CSS.escape(String(nextId))}"]`)?.scrollIntoView({ block: 'nearest' })
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filtered, selectedId, setSelectedId])

  const missingJdInView = useMemo(() => filtered.filter(j => j.url && String(j.jdText || '').length < 200), [filtered])

  const selectedJob = (data.jobs || []).find(j => j.id === selectedId) || null
  const selectedIndex = filtered.findIndex(j => j.id === selectedId)
  const goRelative = (delta) => {
    if (!filtered.length) return
    const base = selectedIndex < 0 ? 0 : selectedIndex + delta
    const nextIdx = Math.max(0, Math.min(filtered.length - 1, base))
    setSelectedId(filtered[nextIdx].id)
    setVisibleCount(c => Math.max(c, nextIdx + 1))
    requestAnimationFrame(() => {
      const id = filtered[nextIdx].id
      document.querySelector(`.jhub-item[data-job-id="${CSS.escape(String(id))}"]`)?.scrollIntoView({ block: 'nearest' })
    })
  }
  const navInfo = { index: selectedIndex, total: filtered.length, onPrev: () => goRelative(-1), onNext: () => goRelative(1) }
  const visibleJobs = filtered.slice(0, visibleCount)
  const onListScroll = (e) => {
    const el = e.currentTarget
    if (visibleCount < filtered.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) {
      setVisibleCount(v => Math.min(filtered.length, v + PAGE_SIZE))
    }
  }

  return (
    <div className={`jhub-workspace ${listHidden ? 'jhub-workspace-nolist' : ''}`} data-selected={selectedJob ? 'true' : 'false'}>
      <div className="jhub-list">
        <div className="jhub-listHeader">
          <h2 className="jhub-listTitle">岗位 <span className="jhub-muted" style={{ fontWeight: 400, fontSize: 12 }}>{filtered.length}/{data.jobs?.length || 0}</span></h2>
          <button type="button" className="jhub-btn jhub-iconbtn" data-active={favOnly} title="只看收藏" onClick={() => setFavOnly(v => !v)}><Icon name={favOnly ? 'starFill' : 'star'} size={15} /></button>
          <button type="button" className="jhub-btn jhub-iconbtn" data-active={showPaste} title={showPaste ? '收起导入' : '粘贴招聘原文导入'} onClick={() => setShowPaste(v => !v)}><Icon name={showPaste ? 'close' : 'plus'} size={15} /></button>
          <button type="button" className="jhub-btn jhub-iconbtn" title="收起列表（宽屏详情）" onClick={() => setListHidden(true)}><Icon name="panelLeft" size={15} /></button>
        </div>
        <div className="jhub-search">
          <span className="jhub-searchLead"><Icon name="search" size={13} /></span>
          <input ref={searchRef} className="jhub-input" style={{ width: '100%', paddingLeft: 27, paddingRight: search ? 28 : 30 }} placeholder="搜索职位 / 公司 / JD（按 / 聚焦）" value={search} onChange={e => setSearch(e.target.value)} />
          {search
            ? <button type="button" className="jhub-searchClear" aria-label="清空搜索" title="清空搜索" onClick={() => { setSearch(''); searchRef.current?.focus() }}><Icon name="close" size={12} /></button>
            : <span className="jhub-searchLead" style={{ left: 'auto', right: 20 }} title="按 / 快速聚焦搜索框">/</span>}
        </div>
        <div className="jhub-quickRow">
          <select className="jhub-select" aria-label="阶段筛选" title="按登记阶段筛选" value={trackFilter} onChange={e => setTrackFilter(e.target.value)}>
            <option value="all">全部阶段</option>
            {(data.trackStatuses || []).map(t => <option key={t.value || '__none__'} value={t.value}>{t.label}</option>)}
          </select>
          <select className="jhub-select" aria-label="排序方式" value={sortBy} onChange={e => setSortBy(e.target.value)}>
            <option value="rank">按综合排名</option>
            <option value="score">按技术粗筛分</option>
            <option value="annual">按最高年薪</option>
            <option value="surplus">按城市月结余</option>
            <option value="deadline">按截止倒计时</option>
            <option value="recent">按最近入库</option>
            <option value="publish">按最新发布</option>
          </select>
          <button type="button" className="jhub-filterToggle" data-active={moreOpen ? 'true' : 'false'} aria-expanded={moreOpen} title="展开/收起更多筛选（平台、城市、学历、经验、时效等）" onClick={() => setMoreOpen(v => !v)}>
            <Icon name="filter" size={12} />筛选
            {moreActiveCount > 0 && <span className="jhub-filterCount">{moreActiveCount}</span>}
          </button>
        </div>

        {moreOpen && (
          <div className="jhub-filterPanel">
            <div className="jhub-filterField" style={{ display: 'block' }}>
              <div className="jhub-row" style={{ flexWrap: 'nowrap', marginBottom: 4 }}>
                <span style={{ width: 52, flex: 'none' }}>平台</span>
                <select className="jhub-select" style={{ flex: 1 }} aria-label="平台筛选" value={platformFilter} onChange={e => setPlatformFilter(e.target.value)}>
                  <option value="">全部平台</option>
                  {platforms.map(p => <option key={p} value={p}>{platformLabel(p)}</option>)}
                </select>
              </div>
              <div className="jhub-row" style={{ flexWrap: 'nowrap' }}>
                <span style={{ width: 52, flex: 'none' }}>城市</span>
                <input className="jhub-input" style={{ flex: 1 }} placeholder="如 北京,上海" value={cityFilter} onChange={e => setCityFilter(e.target.value)} />
                <button type="button" className="jhub-btn" style={{ padding: '2px 6px' }} title="北京/上海/深圳/杭州/广州" onClick={() => setCityFilter(cityFilter === HOT5_CITY_TEXT ? '' : HOT5_CITY_TEXT)}>5城</button>
              </div>
            </div>
            <div className="jhub-filterField">
              <span>学历</span>
              <select className="jhub-select" value={degreeFilter} onChange={e => setDegreeFilter(e.target.value)}>
                <option value="">学历：全部</option>
                <option value="本科">仅本科岗</option>
                <option value="本科,大专">大专/本科岗</option>
              </select>
            </div>
            <div className="jhub-filterField">
              <span>经验</span>
              <select className="jhub-select" value={experienceRule} onChange={e => setExperienceRule(e.target.value)}>
                <option value="">经验：全部</option>
                {EXPERIENCE_RULES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
            <div className="jhub-filterField">
              <span>发布</span>
              <select className="jhub-select" value={maxPublishDays} onChange={e => setMaxPublishDays(e.target.value)}>
                <option value="">发布时间：全部</option>
                <option value="7">近7天发布</option>
                <option value="14">近14天发布</option>
                <option value="30">近30天发布</option>
              </select>
            </div>
            <div className="jhub-row" style={{ gap: 12, marginTop: 2 }}>
              <label className="jhub-check"><input type="checkbox" checked={activeHrOnly} onChange={e => setActiveHrOnly(e.target.checked)} /> HR近期活跃</label>
              <label className="jhub-check"><input type="checkbox" checked={hasFullJd} onChange={e => setHasFullJd(e.target.checked)} /> 完整JD</label>
              <label className="jhub-check" style={{ marginLeft: 'auto' }} title="包含被排除词或手动归档的岗位"><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> 含归档</label>
            </div>
            {(missingJdInView.length > 0 || enriching) && (
              <div className="jhub-row" style={{ marginTop: 8, paddingTop: 6, borderTop: '.5px solid var(--dsw-alias-border-l1)' }}>
                <button type="button" className="jhub-btn" disabled={Boolean(enriching) || !missingJdInView.length} onClick={() => runEnrichBatch(missingJdInView.slice(0, 5).map(j => j.id))}>
                  {enriching ? enriching + '…' : `补全缺 JD 前${Math.min(5, missingJdInView.length)}条（共${missingJdInView.length}）`}
                </button>
                {!enriching && <span className="jhub-muted" style={{ fontSize: 11 }}>后台串行补全</span>}
              </div>
            )}
          </div>
        )}

        {!moreOpen && enriching && (
          <div className="jhub-muted" style={{ padding: '0 12px 6px', fontSize: 11.5 }}>{enriching}…（不锁面板）</div>
        )}

        {(filterChips.length > 0 || search) && (
          <div className="jhub-chipBar">
            {filterChips.map(c => (
              <span key={c.key} className="jhub-filterChip" title={c.label}>
                <span className="jhub-filterChipText">{c.label}</span>
                <button type="button" className="jhub-filterChipX" aria-label={`移除筛选 ${c.label}`} onClick={() => clearFilterKey(c.key)}><Icon name="close" size={10} /></button>
              </span>
            ))}
            {(filterChips.length > 0 || search) && (
              <button type="button" className="jhub-btn jhub-btn-ghost" style={{ minHeight: 22, height: 22, padding: '0 6px', fontSize: 11 }} onClick={() => { resetAllFilters(); setSearch('') }}>清空</button>
            )}
          </div>
        )}

        {showPaste && (
          <div style={{ padding: '0 12px 8px' }}>
            <div className="jhub-subcard" style={{ marginTop: 0 }}>
              <div className="jhub-row" style={{ marginBottom: 6 }}>
                <button type="button" className={`jhub-btn ${importMode === 'text' ? 'jhub-btn-primary' : ''}`} onClick={() => setImportMode('text')}>粘贴原文(##)</button>
                <button type="button" className={`jhub-btn ${importMode === 'json' ? 'jhub-btn-primary' : ''}`} onClick={() => setImportMode('json')}>JSON</button>
                <button type="button" className="jhub-btn" onClick={() => { setPasteText(SAMPLE_TEXT); setImportMode('text') }}>示例</button>
              </div>
              <textarea className="jhub-ta" rows={5} placeholder={importMode === 'text' ? '每个岗位用「## 岗位名」开头；自动识别月薪、薪数、城市-区、HC、截止日期、HR·公司、技术栈…' : 'JSON 数组：[{title, company, city, salary, url, jdText}]'} value={pasteText} onChange={e => setPasteText(e.target.value)} />
              <div className="jhub-row" style={{ marginTop: 6 }}>
                <input className="jhub-input" style={{ width: 80 }} value={pastePlatform} onChange={e => setPastePlatform(e.target.value)} placeholder="平台标签" />
                <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy || !pasteText.trim()} onClick={() => runAction('解析导入中', async () => {
                  if (importMode === 'json') {
                    const items = JSON.parse(pasteText)
                    const r = await apiFetch('/import', { method: 'POST', body: { items, platform: pastePlatform } })
                    setPasteText('')
                    return `JSON 导入完成：新增 ${r.inserted}，去重 ${r.duplicates}`
                  }
                  const r = await apiFetch('/parse-text', { method: 'POST', body: { text: pasteText, platform: pastePlatform } })
                  setPasteText('')
                  setShowPaste(false)
                  return `原文解析 ${r.parsedCount} 条：新增 ${r.inserted}，更新 ${r.updated}，去重 ${r.duplicates}`
                })}>解析并保存</button>
              </div>
            </div>
          </div>
        )}

        {compareIds.length > 0 && (
          <div className="jhub-compareBar">
            <span style={{ flex: 1 }}>已勾选对比 <b>{compareIds.length}/8</b></span>
            <button type="button" className="jhub-btn jhub-btn-primary" style={{ minHeight: 24, height: 24 }} onClick={() => openCompareView()}>去对比/排名 →</button>
            <button type="button" className="jhub-btn jhub-btn-ghost" style={{ minHeight: 24, height: 24, padding: '0 6px' }} onClick={() => compareIds.slice().forEach(id => toggleCompare(id))}>清空</button>
          </div>
        )}

        <div className="jhub-listBody" onScroll={onListScroll}>
          {filtered.length === 0 && (
            <div className="jhub-muted" style={{ padding: 18, textAlign: 'center' }}>
              {(data.jobs || []).length === 0 ? (
                <div>暂无岗位。点右上角「＋」粘贴招聘原文，也可到「监控与设置」添加采集源。</div>
              ) : (
                <>
                  <div>没有符合当前筛选条件的岗位</div>
                  <button type="button" className="jhub-btn" style={{ marginTop: 10 }} onClick={() => { resetAllFilters(); setSearch('') }}>清空全部筛选</button>
                </>
              )}
            </div>
          )}
          {visibleJobs.map(j => (
            <div key={j.id} data-job-id={j.id} className="jhub-item" role="button" tabIndex={0} aria-current={selectedJob?.id === j.id ? 'true' : 'false'}
              onClick={() => setSelectedId(j.id)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(j.id) } }}>
              <button type="button" className="jhub-btn jhub-iconbtn jhub-itemFav" data-active={j.favorite} title={j.favorite ? '取消收藏' : '收藏'} onClick={e => {
                e.stopPropagation()
                runAction('切换收藏', () => apiFetch('/jobs/favorite', { method: 'POST', body: { jobId: j.id, favorite: !j.favorite } }))
              }}><Icon name={j.favorite ? 'starFill' : 'star'} size={14} /></button>
              <div className="jhub-itemText">
                <div className="jhub-itemTitle" title={j.title}>{j.title}</div>
                <div className="jhub-itemMeta">
                  <span className="jhub-salary">{jobSalaryText(j) || '面议'}</span>
                  <span className="jhub-ellipsis" style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' }}>{j.city || '-'}</span>
                </div>
                <div className="jhub-itemMeta">
                  <span className="jhub-ellipsis">{j.company || '-'}</span>
                  <span className="jhub-itemScore" title={`匹配度 ${j.skillMatch?.proficiencyRate ?? j.checklist?.rate ?? 0}%，当前库综合排名 #${j.rankPos || '-'}`}>匹配 {j.skillMatch?.proficiencyRate ?? j.checklist?.rate ?? 0}% · #{j.rankPos || '-'}</span>
                </div>
                {(j.trackStatus || j.hrActive || j.deadline) && (
                  <div className="jhub-itemMeta jhub-itemMetaWrap" style={{ fontSize: 11.5 }}>
                    {j.trackStatus && <span className="jhub-badge jhub-ok">{TRACK_LABEL[j.trackStatus] || j.trackStatus}</span>}
                    {j.hrActive && <span className={/活跃|在线|分钟前/.test(j.hrActive) ? 'jhub-ok' : 'jhub-muted'} style={{ fontSize: 11.5 }}>{j.hrActive}</span>}
                    {j.deadline && <DeadlineText days={j.rank?.daysLeft} deadline={j.deadline} />}
                  </div>
                )}
              </div>
              <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 'none', paddingTop: 2 }}>
                <input type="checkbox" title="加入对比" aria-label={`加入对比：${j.title}`} checked={compareIds.includes(j.id)} onChange={() => toggleCompare(j.id)} style={{ cursor: 'pointer', margin: 0 }} />
              </div>
            </div>
          ))}
          {filtered.length > 0 && (
            <div className="jhub-listFooter">
              {visibleCount < filtered.length
                ? <button type="button" className="jhub-btn jhub-btn-ghost" onClick={() => setVisibleCount(v => Math.min(filtered.length, v + PAGE_SIZE))}>显示更多（还有 {filtered.length - visibleCount} 条）↓</button>
                : <span>已显示全部 {filtered.length} 条 · ↑↓ 切换岗位</span>}
            </div>
          )}
        </div>
      </div>

      {selectedJob ? (
        <JobDetail key={`detail-${selectedJob.id}`} job={selectedJob} data={data} runAction={runAction} busy={busy} onSaveSkills={(skills) => runAction('更新简历技能', () =>
          apiFetch('/resume/profile', { method: 'POST', body: { resumeProfile: { ...(data.resumeProfile || {}), skills } } }))}
          listHidden={listHidden} onShowList={() => setListHidden(false)} onMobileBack={() => setSelectedId(null)}
          openInboxView={openInboxView} openInboxThread={openInboxThread}
          onEnrichDetail={runEnrichBatch} enriching={enriching} navInfo={navInfo} />
      ) : (
        <div className="jhub-detail jhub-placeholder">
          <div>
            {listHidden && <button type="button" className="jhub-btn" style={{ marginBottom: 12 }} onClick={() => setListHidden(false)}><Icon name="panelLeft" size={14} />展开岗位列表</button>}
            <p style={{ fontSize: 15, fontWeight: 600 }}>选择一个岗位查看详情</p>
            <p className="jhub-muted">点击卡片或按 ↑ / ↓ 切换岗位（按 / 搜索）；点星标收藏、勾选加入对比，「筛选」展开城市/经验/学历条件。</p>
            <div className="jhub-row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button type="button" className="jhub-btn" onClick={() => { setShowPaste(true); setListHidden(false) }}>粘贴招聘原文导入</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
