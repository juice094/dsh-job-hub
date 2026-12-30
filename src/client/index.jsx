import React, { useCallback, useEffect, useState } from 'react'
import { apiFetch } from './api.js'
import { CSS } from './styles.js'
import { Icon } from './icons.jsx'
import { Workspace } from './components/Workspace.jsx'
import { RecommendHub } from './components/RecommendHub.jsx'
import { CompareRank } from './components/CompareRank.jsx'
import { ReviewQueue } from './components/ReviewQueue.jsx'
import { ResumeCenter } from './components/ResumeCenter.jsx'
import { MonitorSettings } from './components/MonitorSettings.jsx'
import { InboxHub } from './components/InboxHub.jsx'
import { ResumeRepo } from './components/ResumeRepo.jsx'
import { Badge, SyncInboxModal } from './components/common.jsx'

export const NS = 'dshJobHub'
export const PANEL_ID = 'dsh-job-hub'
export const inject = ['slots', 'locale']

function PanelIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.7 7V5.9a2 2 0 0 1 2-2h2.6a2 2 0 0 1 2 2V7" />
      <rect x="3.7" y="7" width="16.6" height="12.4" rx="3" />
      <path d="M12 9.5 12.9 11.5 14.9 12.3 12.9 13.2 12 15.2 11.1 13.2 9.1 12.3 11.1 11.5Z" fill="currentColor" stroke="none" />
      <circle cx="16.7" cy="10" r="1.05" fill="currentColor" stroke="none" />
    </svg>
  )
}

function JobHubPage() {
  const [view, setView] = useState('workspace')
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeTone, setNoticeTone] = useState('ok')
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [compareIds, setCompareIds] = useState([])
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [inboxTargetThreadId, setInboxTargetThreadId] = useState('')
  const [repoTargetPath, setRepoTargetPath] = useState('')
  const [resumeTplPlatform, setResumeTplPlatform] = useState('')

  const load = useCallback(async () => {
    const data = await apiFetch('/state')
    setState(data)
    return data
  }, [])

  useEffect(() => {
    load().catch(e => setError(e.message))
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') load().catch(() => {})
    }, 8000)
    return () => clearInterval(timer)
  }, [load])

  const runAction = useCallback(async (label, fn) => {
    if (busy) return undefined
    setBusy(label)
    setError('')
    setNotice('')
    setNoticeTone('ok')
    try {
      const out = await fn()
      await load()
      if (typeof out === 'string' && out) setNotice(out)
      else if (out && typeof out.notice === 'string' && out.notice) {
        setNotice(out.notice)
        setNoticeTone(out.tone === 'warn' ? 'warn' : 'ok')
      }
      return out
    } catch (e) {
      setError(`${label}失败：${e.message}`)
      try { await load() } catch { /* ignore reload failure */ }
      return undefined
    } finally {
      setBusy('')
    }
  }, [busy, load])

  // Auto-dismiss info/warn toasts after 6s so they never cover bottom-right badges for long.
  useEffect(() => {
    if (!notice) return undefined
    const t = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(t)
  }, [notice])

  const toggleCompare = useCallback((jobId) => {
    setCompareIds(prev => prev.includes(jobId) ? prev.filter(x => x !== jobId) : (prev.length >= 8 ? prev : [...prev, jobId]))
  }, [])

  const clearInboxTarget = useCallback(() => setInboxTargetThreadId(''), [])
  const clearRepoTarget = useCallback(() => setRepoTargetPath(''), [])
  const clearResumeTplTarget = useCallback(() => setResumeTplPlatform(''), [])

  const openWorkspace = useCallback(() => setView('workspace'), [])
  const openInboxView = useCallback((threadId) => {
    setInboxTargetThreadId(threadId || '')
    setView('inbox')
  }, [])
  const openInboxThread = useCallback((threadId) => {
    setInboxTargetThreadId(threadId || '')
    setView('inbox')
  }, [])
  const openRepoFile = useCallback((relPath) => {
    setRepoTargetPath(relPath || '')
    setView('repo')
  }, [])
  const openResumeTemplate = useCallback((platformKey) => {
    setResumeTplPlatform(platformKey || 'boss')
    setView('resume')
  }, [])

  const ex = state?.executor || {}
  const pendingCount = (state?.tasks || []).filter(t => t.status === 'pending').length
  const activeJobCount = (state?.jobs || []).filter(j => j.status !== 'archived').length
  const unreadTotal = state?.inboxSummary?.unreadTotal || 0
  const resumeVariant = state?.resumeProfile?.variant || ''

  const navItems = [
    { key: 'workspace', label: '岗位工作台', icon: 'briefcase' },
    { key: 'recommend', label: '本地推荐', icon: 'compass', title: '基于收藏与历史投递的本地向量推荐与岗位搜索' },
    { key: 'inbox', label: '私信聚合', icon: 'message', count: unreadTotal || 0, hot: unreadTotal > 0, title: unreadTotal ? `${unreadTotal} 条未读消息预览` : '' },
    { key: 'repo', label: '简历仓库', icon: 'repo' },
    { key: 'resume', label: '简历与模板', icon: 'resume' },
    { key: 'compare', label: '比较排名', icon: 'compare', count: compareIds.length },
    { key: 'review', label: '审批', icon: 'listCheck', count: pendingCount, hot: pendingCount > 0 },
    { key: 'settings', label: '监控与设置', icon: 'settings' },
  ]

  return (
    <div className="jhub-root">
      <style>{CSS}</style>
      <div className="jhub-topbar">
        <div className="jhub-brand">
          <span className="jhub-brandGlyph"><Icon name="briefcase" size={16} /></span>
          <span>求职聚合助手</span>
        </div>
        <div className="jhub-kpiStrip">
          <button type="button" className="jhub-kpi jhub-kpi-click" title="打开简历与模板中心" onClick={() => setView('resume')}>
            <Icon name="resume" size={12} />简历：<b>{resumeVariant === 'java' ? 'Java 保底' : resumeVariant === 'agent' ? 'Agent 主投' : '本地画像'}</b>
          </button>
          <button type="button" className="jhub-kpi jhub-kpi-click" title="活跃岗位数（点击查看工作台）" onClick={() => setView('workspace')}>岗位 <b>{activeJobCount}</b></button>
          <button type="button" className="jhub-kpi jhub-kpi-click" title="私信聚合未读（点击查看）" onClick={() => setView('inbox')}>
            未读私信 <b className={unreadTotal ? 'jhub-warn' : ''}>{unreadTotal}</b>
          </button>
          <button type="button" className="jhub-kpi jhub-kpi-click" title="已同步为在线状态的账号（点击查看）" onClick={() => setView('inbox')}>
            在线账号 <b>{state?.inboxSummary?.onlineAccounts || 0}/{state?.inboxSummary?.totalAccounts || 0}</b>
          </button>
        </div>
        <span className="jhub-spacer" />
        <div className="jhub-topActions">
          {busy && <Badge tone="brand">{busy}…</Badge>}
          {ex.estop && <Badge tone="err">急停已触发</Badge>}
          {!ex.estop && ex.paused && <Badge tone="warn">已暂停</Badge>}
          {ex.circuitOpen && <Badge tone="err">熔断保护中</Badge>}
          <button type="button" className="jhub-badge jhub-kpi-click" style={{ cursor: 'pointer', background: 'transparent' }} title="查看安全与执行模式设置" onClick={() => setView('settings')}>
            {ex.dryRun ? 'DRY_RUN 模拟模式' : 'LIVE 浏览器填入'}
          </button>
          <button type="button" className="jhub-btn jhub-btn-primary" onClick={() => setSyncModalOpen(true)}>
            <Icon name="sync" size={13} />同步账号与私信
          </button>
          <button type="button" className="jhub-btn jhub-iconbtn" title="刷新数据" disabled={!!busy} onClick={() => runAction('刷新', () => load().then(() => ''))}>
            <Icon name="refresh" size={15} />
          </button>
          {!ex.estop && !ex.paused
            ? <button type="button" className="jhub-btn jhub-btn-ghost" disabled={!!busy} onClick={() => runAction('暂停', () => apiFetch('/control', { method: 'POST', body: { action: 'pause' } }))}>暂停</button>
            : <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('恢复', () => apiFetch('/control', { method: 'POST', body: { action: 'resume' } }))}>{ex.estop ? '解除急停' : '恢复'}</button>}
          {ex.circuitOpen && <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('重置熔断', () => apiFetch('/control', { method: 'POST', body: { action: 'reset_circuit' } }))}>重置熔断</button>}
          <button type="button" className="jhub-btn jhub-btn-danger" title={ex.estop ? '急停已生效；恢复需点击左侧「解除急停」' : '紧急停止所有自动化执行（恢复只能由你本人点击）'} disabled={!!busy || ex.estop}
            onClick={() => runAction('急停', () => apiFetch('/control', { method: 'POST', body: { action: 'estop' } }))}>
            <Icon name="stop" size={13} />{ex.estop ? '急停中' : '急停'}
          </button>
        </div>
      </div>

      <nav className="jhub-nav" aria-label="求职助手主导航">
        {navItems.map(item => (
          <button key={item.key} type="button" className="jhub-navbtn" data-active={view === item.key} title={item.title || undefined} onClick={() => setView(item.key)}>
            <Icon name={item.icon} size={14} />
            <span>{item.label}</span>
            {(item.count || 0) > 0 && <span className="jhub-navCount" data-hot={item.hot ? 'true' : 'false'}>{item.count > 99 ? '99+' : item.count}</span>}
          </button>
        ))}
      </nav>

      {(notice || error) && (
        <div className="jhub-toastStack">
          {notice && (
            <div className="jhub-banner" style={noticeTone === 'warn' ? { borderLeftColor: 'var(--dsw-alias-state-warn-primary)' } : undefined} role="status">
              <Icon name={noticeTone === 'warn' ? 'alert' : 'check'} size={15} className={noticeTone === 'warn' ? 'jhub-warn' : 'jhub-ok'} style={{ marginTop: 2 }} />
              <span className="jhub-bannerText">{notice}</span>
              <button type="button" className="jhub-btn jhub-iconbtn" style={{ width: 22, minWidth: 22, height: 22, minHeight: 22 }} aria-label="关闭提示" onClick={() => setNotice('')}><Icon name="close" size={13} /></button>
            </div>
          )}
          {error && (
            <div className="jhub-banner jhub-banner-err" role="alert">
              <Icon name="alert" size={15} className="jhub-err" style={{ marginTop: 2 }} />
              <span className="jhub-bannerText">{error}</span>
              <button type="button" className="jhub-btn jhub-iconbtn" style={{ width: 22, minWidth: 22, height: 22, minHeight: 22 }} aria-label="关闭错误" onClick={() => setError('')}><Icon name="close" size={13} /></button>
            </div>
          )}
        </div>
      )}

      {!state && <div style={{ padding: 28 }} className="jhub-muted">正在加载求职聚合数据…</div>}
      {state && view === 'workspace' && (
        <Workspace
          data={state} runAction={runAction} busy={busy}
          selectedId={selectedId} setSelectedId={setSelectedId}
          compareIds={compareIds} toggleCompare={toggleCompare}
          openCompareView={() => setView('compare')}
          openInboxView={openInboxView} openInboxThread={openInboxThread}
          reloadState={load} notify={(msg, tone = 'ok') => { setError(''); setNotice(msg); setNoticeTone(tone) }}
        />
      )}
      {state && view === 'recommend' && (
        <RecommendHub data={state} selectedId={selectedId} reloadState={load} onOpenJob={(id) => { setSelectedId(id); setView('workspace') }} />
      )}
      {state && view === 'inbox' && (
        <InboxHub
          data={state} runAction={runAction} busy={busy}
          openSyncModal={() => setSyncModalOpen(true)}
          setSelectedId={setSelectedId} openWorkspace={openWorkspace}
          initialThreadId={inboxTargetThreadId} onConsumeInitialThread={clearInboxTarget}
        />
      )}
      {state && view === 'repo' && (
        <ResumeRepo
          data={state} runAction={runAction} busy={busy}
          openResumeTemplate={openResumeTemplate}
          initialPath={repoTargetPath} onConsumeInitialPath={clearRepoTarget}
        />
      )}
      {state && view === 'resume' && (
        <ResumeCenter
          data={state} runAction={runAction} busy={busy}
          setSelectedId={setSelectedId} openWorkspace={openWorkspace}
          initialPlatform={resumeTplPlatform} onConsumeInitialPlatform={clearResumeTplTarget}
          openRepoFile={openRepoFile}
        />
      )}
      {state && view === 'compare' && (
        <div className="jhub-body" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <CompareRank data={state} compareIds={compareIds} setCompareIds={setCompareIds}
            setSelectedId={setSelectedId} openWorkspace={() => setView('workspace')} busy={busy} />
        </div>
      )}
      {state && view === 'review' && (
        <div className="jhub-body" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <ReviewQueue data={state} runAction={runAction} busy={busy} />
        </div>
      )}
      {state && view === 'settings' && (
        <div className="jhub-body" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <MonitorSettings data={state} runAction={runAction} busy={busy} />
        </div>
      )}

      {syncModalOpen && state && (
        <SyncInboxModal data={state} runAction={runAction} busy={busy} onClose={() => setSyncModalOpen(false)} />
      )}
    </div>
  )
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh: { panel: '求职' }, en: { panel: 'Jobs' } }), 'job-hub: client locale')
  const t = ctx.locale.bind(NS)
  const PageComponent = () => <JobHubPage />
  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, PageComponent)), 'job-hub: main slot')
  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => t('panel'), locale: NS,
  }, PanelIcon)), 'job-hub: sidebar panel icon')
}
