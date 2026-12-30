import React, { useMemo, useState } from 'react'
import { fmtK, fmtTime, TRACK_LABEL, platformLabel } from '../api.js'
import { jobSalaryText } from '../job-filters.js'

function salaryWithMonths(j) {
  const s = jobSalaryText(j)
  if (!s) return '-'
  return s && !/薪/.test(s) && j.months ? `${s}·${j.months}薪` : s
}

export function CompareRank({ data, compareIds, setCompareIds, setSelectedId, openWorkspace, busy }) {
  const [mode, setMode] = useState('compare') // compare | ranking
  const [rankQuery, setRankQuery] = useState('')
  const [rankLimit, setRankLimit] = useState(100)
  const jobs = data.jobs || []
  const selectedJobs = useMemo(() => compareIds.map(id => jobs.find(j => j.id === id)).filter(Boolean), [compareIds, jobs])
  const ranked = useMemo(() => [...jobs].filter(j => j.status !== 'archived').sort((a, b) => (b.rank?.overall || 0) - (a.rank?.overall || 0)), [jobs])
  const filteredRanked = useMemo(() => {
    const q = rankQuery.trim().toLowerCase()
    if (!q) return ranked
    return ranked.filter(j => `${j.title || ''} ${j.company || ''} ${j.city || ''}`.toLowerCase().includes(q))
  }, [ranked, rankQuery])

  const chartJobs = selectedJobs.length >= 1 ? selectedJobs : ranked.slice(0, 4)
  const usingAutoPick = selectedJobs.length === 0

  // Tech matrix across compared/chart jobs: union of their detected tech terms, ordered by frequency.
  const techMatrix = useMemo(() => {
    const cnt = new Map()
    for (const j of chartJobs) {
      for (const t of new Set(j.tech || [])) cnt.set(t, (cnt.get(t) || 0) + 1)
    }
    return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([t]) => t)
  }, [chartJobs])

  const techFreqAll = useMemo(() => {
    const src = chartJobs
    const cnt = {}
    for (const j of src) for (const t of (j.tech || [])) cnt[t] = (cnt[t] || 0) + 1
    return Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 25)
  }, [chartJobs])

  const deadlines = useMemo(() => chartJobs.filter(j => j.deadline).map(j => ({ j, days: j.rank?.daysLeft })).sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999)), [chartJobs])

  const pickTop4 = () => setCompareIds(ranked.slice(0, 4).map(j => j.id))

  const buildMarkdown = (list) => {
    const lines = [
      '| 排名 | 职位 | 公司 | 城市 | 月薪 | 薪数 | 年薪区间 | 月结余参考 | 综合分 | 技术命中 | 截止 |',
      '|---|---|---|---|---|---|---|---|---|---|---|',
    ]
    list.forEach((j, i) => {
      const e = j.economics || {}
      lines.push(`| ${i + 1} | ${j.title} | ${j.company || '-'} | ${j.city || '-'} | ${jobSalaryText(j) || '-'} | ${j.months || 12} | ${e.annualMinWan != null ? `${e.annualMinWan}~${e.annualMaxWan}万` : '-'} | ${e.surplusK != null ? `${e.surplusK}k/月` : '-'} | ${j.rank?.overall ?? j.score} | ${j.checklist?.rate ?? 0}% | ${j.deadline || '-'} |`)
    })
    return lines.join('\n')
  }

  const copyMarkdown = (list) => {
    navigator.clipboard?.writeText(buildMarkdown(list))
  }

  const downloadCsv = (list) => {
    const rows = [['职位', '公司', '城市', '月薪区间K', '薪数', '年薪下限万', '年薪上限万', '城市消费指数', '月成本元', '月结余K', '综合排名分', '条目命中率%', '语义分', 'HC', '截止日期', '登记状态', '收藏']]
    for (const j of list) {
      const e = j.economics || {}
      rows.push([j.title, j.company, j.city, j.payMin !== null ? `${j.payMin}-${j.payMax}` : '', j.months, e.annualMinWan ?? '', e.annualMaxWan ?? '', e.costIndex, e.monthlyCostYuan, e.surplusK ?? '', j.rank?.overall ?? '', j.checklist?.rate ?? '', j.semanticScore ?? '', j.hc ?? '', j.deadline, TRACK_LABEL[j.trackStatus] || '未登记', j.favorite ? '是' : '否'])
    }
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `job-compare-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  }

  const renderPayChart = (list) => {
    const withPay = list.filter(j => j.payMin !== null && j.payMin !== undefined)
    if (!withPay.length) return <div className="jhub-muted">所选岗位暂无解析出的数值月薪（可粘贴原文自动解析薪资与薪数）。</div>
    const maxV = Math.max(...withPay.map(j => (j.payMax || j.payMin) * (j.months || 12)))
    return withPay.map(j => {
      const months = j.months || 12
      const base = (j.payMax || j.payMin) * 12
      const total = (j.payMax || j.payMin) * months
      const extra = Math.max(0, total - base)
      return (
        <div className="jhub-barRow" key={j.id}>
          <div className="jhub-barLabel">
            <span><strong>{j.company || '未知公司'}</strong> · {j.title}</span>
            <span>{j.payMin}-{j.payMax}k × {months}薪 → <b>{fmtK(j.payMin * months)} ~ {fmtK(total)}</b></span>
          </div>
          <div className="jhub-barTrack">
            <div className="jhub-barFill" style={{ width: `${base / maxV * 100}%`, background: '#60a5fa' }} />
            <div className="jhub-barFill" style={{ width: `${extra / maxV * 100}%`, background: '#f59e0b' }} />
          </div>
        </div>
      )
    })
  }

  const detailTable = (list, showRank) => (
    <div className="jhub-scroll">
      <table className="jhub-table" style={{ minWidth: 1020 }}>
        <thead><tr>
          <th>{showRank ? '名次' : '对比'}</th><th style={{ minWidth: 200 }}>职位 / 公司</th><th>城市</th><th>月薪·薪数</th><th>年薪区间</th>
          <th>消费指数</th><th>预计月结余</th><th>HC</th><th>截止倒计时</th><th>技术命中</th><th>语义分</th><th>综合分</th><th></th>
        </tr></thead>
        <tbody>
          {list.map((j, i) => {
            const overall = j.rank?.overall ?? j.score ?? 0
            return (
              <tr key={j.id}>
                <td className="jhub-nowrap">{showRank ? <strong>#{i + 1}</strong> : i + 1}</td>
                <td style={{ maxWidth: 300 }}><strong>{j.title}</strong><div className="jhub-muted">{j.company || '-'} · {platformLabel(j.platform)}</div></td>
                <td className="jhub-nowrap">{j.city || '-'}</td>
                <td className="jhub-nowrap jhub-salary">{salaryWithMonths(j)}</td>
                <td className="jhub-nowrap">{j.economics?.annualMinWan != null ? `${j.economics.annualMinWan}~${j.economics.annualMaxWan}万` : '-'}</td>
                <td className="jhub-nowrap">{j.economics?.costIndex ?? '-'}<div className="jhub-muted">{j.economics?.matchedCity || '-'}</div></td>
                <td className={`jhub-nowrap ${j.economics?.surplusK >= 10 ? 'jhub-ok' : ''}`}>{j.economics?.surplusK != null ? `${j.economics.surplusK}k` : '-'}</td>
                <td className="jhub-nowrap">{j.hc ?? '-'}</td>
                <td className="jhub-nowrap">{j.deadline ? <span className={(j.rank?.daysLeft ?? 99) < 30 ? 'jhub-err' : ''}>{j.rank?.daysLeft ?? '-'}天</span> : '-'}</td>
                <td className="jhub-nowrap">{j.checklist?.rate ?? 0}%</td>
                <td className="jhub-nowrap">{j.semanticScore !== null && j.semanticScore !== undefined ? Math.round(j.semanticScore) : '-'}</td>
                <td className="jhub-nowrap"><strong className="jhub-ok">{overall}</strong><span className="jhub-miniTrack"><span className="jhub-miniFill" style={{ width: `${Math.min(100, Math.max(0, overall))}%` }} /></span></td>
                <td className="jhub-nowrap">
                  <button className="jhub-btn" onClick={() => { setSelectedId(j.id); openWorkspace() }}>详情</button>
                </td>
              </tr>
            )
          })}
          {!list.length && <tr><td colSpan={13} className="jhub-muted">暂无数据</td></tr>}
        </tbody>
      </table>
    </div>
  )

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
      <div style={{ maxWidth: 1160, margin: '0 auto' }}>
        <div className="jhub-card">
          <div className="jhub-row">
            <strong style={{ fontSize: 15 }}>比较与排名中心</strong>
            <button className={`jhub-btn ${mode === 'compare' ? 'jhub-btn-primary' : ''}`} onClick={() => setMode('compare')}>勾选岗位对比</button>
            <button className={`jhub-btn ${mode === 'ranking' ? 'jhub-btn-primary' : ''}`} onClick={() => setMode('ranking')}>全库综合排名榜 ({ranked.length})</button>
            <span className="jhub-spacer" />
            <button className="jhub-btn" onClick={() => { pickTop4(); setMode('compare') }}>选排名前 4 对比</button>
            {compareIds.length > 0 && <button className="jhub-btn" onClick={() => setCompareIds([])}>清空勾选</button>}
            <button className="jhub-btn" onClick={() => copyMarkdown(mode === 'ranking' ? ranked.slice(0, 50) : chartJobs)}>复制 Markdown 表</button>
            <button className="jhub-btn" onClick={() => downloadCsv(mode === 'ranking' ? ranked : chartJobs)}>导出 CSV</button>
          </div>
        </div>

        {mode === 'compare' && (
          <>
            <div className="jhub-card">
              <strong>{usingAutoPick ? '尚未勾选岗位：下方预览显示排名前 4 的岗位' : `已选 ${selectedJobs.length} 个岗位进行对比`}</strong>
              <div style={{ marginTop: 10 }}>{detailTable(chartJobs, false)}</div>
            </div>

            <div className="jhub-card">
              <strong>年薪对比</strong> <span className="jhub-muted">（蓝 = 12 个月常规，橙 = 第 13 薪起的额外期数）</span>
              <div style={{ marginTop: 10 }}>{renderPayChart(chartJobs)}</div>
            </div>

            <div className="jhub-card">
              <strong>城市收入与结余构成</strong> <span className="jhub-muted">（条总长 = 月均年薪摊销 · 橙 = 月均生活+房租成本 · 绿 = 预计攒下的月结余）</span>
              <div style={{ marginTop: 10 }}>
                {(() => {
                  const withPay = chartJobs.filter(j => j.economics?.monthlyAvgK != null && j.economics?.surplusK != null)
                  if (!withPay.length) return <div className="jhub-muted">暂无可计算的月薪数据</div>
                  const maxM = Math.max(...withPay.map(j => j.economics.monthlyAvgK), 1)
                  return withPay.map(j => (
                    <div key={j.id} className="jhub-barRow">
                      <div className="jhub-barLabel"><span className="jhub-ellipsis"><strong>{j.company || j.title}</strong> · {j.economics.matchedCity}（指数 {j.economics.costIndex}）</span><span className="jhub-nowrap">月均摊 {j.economics.monthlyAvgK}k − 成本 {(j.economics.monthlyCostYuan / 1000).toFixed(1)}k = <b className={j.economics.surplusK >= 0 ? 'jhub-ok' : 'jhub-err'}>结余 {j.economics.surplusK}k</b></span></div>
                      <div className="jhub-barTrack">
                        <div className="jhub-barFill" style={{ width: `${Math.min(100, (j.economics.monthlyCostYuan / 1000) / maxM * 100)}%`, background: '#f59e0b' }} title={`月成本 ${(j.economics.monthlyCostYuan / 1000).toFixed(1)}k`} />
                        <div className="jhub-barFill" style={{ width: `${Math.max(0, j.economics.surplusK) / maxM * 100}%`, background: '#34d399' }} title={`月结余 ${j.economics.surplusK}k`} />
                      </div>
                    </div>
                  ))
                })()}
              </div>
            </div>

            <div className="jhub-card">
              <strong>技术条目命中矩阵</strong> <span className="jhub-muted">（● 我会且JD要求 · ○ JD要求但我未标会 · ◇ 我掌握但JD未提）</span>
              <div className="jhub-scroll" style={{ marginTop: 8 }}>
                <table className="jhub-table" style={{ textAlign: 'center' }}>
                  <thead><tr><th style={{ textAlign: 'left' }}>技术条目</th>{chartJobs.map(j => <th key={j.id} style={{ textAlign: 'center' }}><div>{(j.company || '未知公司').slice(0, 12)}</div><div className="jhub-muted" style={{ fontWeight: 400 }}>{j.title.slice(0, 12)}</div></th>)}</tr></thead>
                  <tbody>
                    {techMatrix.map(t => (
                      <tr key={t}>
                        <td><strong>{t}</strong></td>
                        {chartJobs.map(j => {
                          const row = (j.checklist?.items || []).find(x => x.name === t)
                          if (!row) return <td key={j.id} className="jhub-muted">·</td>
                          if (row.state === 'hit') return <td key={j.id}><span className="jhub-hitPill jhub-hitYes">●</span></td>
                          if (row.state === 'missing') return <td key={j.id}><span className="jhub-hitPill jhub-hitMiss">○</span></td>
                          return <td key={j.id}><span className="jhub-hitPill jhub-hitBonus">◇</span></td>
                        })}
                      </tr>
                    ))}
                    {!techMatrix.length && <tr><td colSpan={chartJobs.length + 1} className="jhub-muted">暂无技术条目数据</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {mode === 'ranking' && (
          <>
            <div className="jhub-card">
              <div className="jhub-row">
                <strong>全库综合排名榜</strong> <span className="jhub-muted">（共 {filteredRanked.length} 个岗位 · 按多维加权综合分排序，点「详情」查看拆解）</span>
                <span className="jhub-spacer" />
                <input className="jhub-input" style={{ width: 240 }} placeholder="筛选榜单：职位 / 公司 / 城市" value={rankQuery} onChange={e => { setRankQuery(e.target.value); setRankLimit(100) }} />
              </div>
              <div style={{ marginTop: 10 }}>{detailTable(filteredRanked.slice(0, rankLimit), true)}</div>
              {filteredRanked.length > rankLimit && (
                <div style={{ textAlign: 'center', marginTop: 10 }}>
                  <button className="jhub-btn" onClick={() => setRankLimit(n => n + 150)}>显示更多（已显示 {Math.min(rankLimit, filteredRanked.length)} / {filteredRanked.length} 条）</button>
                </div>
              )}
            </div>
            <div className="jhub-card">
              <strong>排名分维度堆叠</strong> <span className="jhub-muted">（紫=技术贡献 · 蓝=薪资贡献 · 绿=城市贡献 · 橙=HC · 红=截止时效）</span>
              <div style={{ marginTop: 10 }}>
                {ranked.slice(0, 20).map(j => {
                  const r = j.rank
                  if (!r) return null
                  const w = r.weights
                  const contrib = {
                    tech: r.breakdown.tech * w.tech,
                    salary: r.breakdown.salary * w.salary,
                    city: r.breakdown.city * w.city,
                    hc: r.breakdown.hc * w.hc,
                    deadline: r.breakdown.deadline * w.deadline,
                  }
                  return (
                    <div key={j.id} className="jhub-barRow">
                      <div className="jhub-barLabel"><span><strong>#{j.rankPos}</strong> {j.company || ''} {j.title.slice(0, 20)}</span><span><b>{r.overall}</b> 分</span></div>
                      <div className="jhub-barTrack">
                        <div className="jhub-barFill" style={{ width: `${contrib.tech}%`, background: '#a78bfa' }} />
                        <div className="jhub-barFill" style={{ width: `${contrib.salary}%`, background: '#60a5fa' }} />
                        <div className="jhub-barFill" style={{ width: `${contrib.city}%`, background: '#34d399' }} />
                        <div className="jhub-barFill" style={{ width: `${contrib.hc}%`, background: '#f59e0b' }} />
                        <div className="jhub-barFill" style={{ width: `${contrib.deadline}%`, background: '#f87171' }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}

        <div className="jhub-card">
          <strong>当前招人数量（HC）对比</strong>
          <div style={{ marginTop: 8 }}>
            {(() => {
              const list = chartJobs.filter(j => j.hc !== null && j.hc !== undefined)
              if (!list.length) return <div className="jhub-muted">暂无 HC 数据（粘贴原文含「招N人 / 招聘人数：N」时自动提取）</div>
              const max = Math.max(...list.map(j => j.hc), 1)
              return list.map(j => (
                <div className="jhub-barRow" key={j.id}>
                  <div className="jhub-barLabel"><span><strong>{j.company || ''}</strong> {j.title.slice(0, 24)}</span><span>{j.hc} 人</span></div>
                  <div className="jhub-barTrack"><div className="jhub-barFill" style={{ width: `${Math.max(2, j.hc / max * 100)}%`, background: '#34d399' }} /></div>
                </div>
              ))
            })()}
          </div>
        </div>

        <div className="jhub-card">
          <strong>技术栈词频</strong> <span className="jhub-muted">（当前图表岗位集）</span>
          <div style={{ marginTop: 8 }}>
            {techFreqAll.map(([t, c]) => (
              <div className="jhub-barRow" key={t}>
                <div className="jhub-barLabel"><span><strong>{t}</strong></span><span>{c} / {chartJobs.length} 个岗位</span></div>
                <div className="jhub-barTrack"><div className="jhub-barFill" style={{ width: `${c / techFreqAll[0][1] * 100}%`, background: '#a78bfa' }} /></div>
              </div>
            ))}
            {!techFreqAll.length && <div className="jhub-muted">暂无技术栈数据</div>}
          </div>
        </div>

        <div className="jhub-card">
          <strong>截止日期倒计时</strong>
          <div style={{ marginTop: 8 }}>
            {deadlines.map(({ j, days }) => (
              <div key={j.id} className="jhub-row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '.5px solid var(--dsw-alias-border-l1)', color: days < 0 ? 'var(--dsw-alias-label-secondary)' : days < 30 ? 'var(--dsw-alias-state-error-primary)' : 'inherit' }}>
                <span><strong>{j.company || ''}</strong> · {j.title}</span>
                <span>{j.deadline} ｜ {days < 0 ? `已过期 ${-days} 天` : days < 30 ? `仅剩 ${days} 天` : `剩余 ${days} 天`}</span>
              </div>
            ))}
            {!deadlines.length && <div className="jhub-muted">暂无截止日期（原文含「截止日期：YYYY年M月D日」时自动识别）</div>}
          </div>
        </div>
        {busy && <div className="jhub-muted">{busy}…</div>}
        <div className="jhub-muted" style={{ paddingBottom: 16 }}>数据更新于 {fmtTime(data.audit?.[0]?.createTime)}</div>
      </div>
    </div>
  )
}
