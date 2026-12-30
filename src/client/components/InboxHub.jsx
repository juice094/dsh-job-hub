import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { apiFetch, fmtTime, platformLabel, PLATFORMS_SYNC, accountStatusLabel, accountStatusTone, copyText } from '../api.js'
import { Icon } from '../icons.jsx'
import { Badge, AccountEditModal, Modal } from './common.jsx'
import { inboxPlatformMatches } from '../job-filters.js'

const HOME_URLS = {
  boss: 'https://www.zhipin.com/web/geek/jobs',
  job51: 'https://we.51job.com/pc/search',
  zhilian: 'https://www.zhaopin.com/',
  liepin: 'https://www.liepin.com/',
}

function MessageBubble({ m }) {
  if (m.direction === 'system') return <div className="jhub-bubble jhub-bubble-system">{m.content}</div>
  const cls = m.direction === 'out' ? 'jhub-bubble jhub-bubble-out' : 'jhub-bubble'
  const label = m.direction === 'in' ? 'HR / 对方' : m.direction === 'out' ? '我（人工外发）' : (m.source === 'preview' ? '最近消息预览' : '消息记录')
  return (
    <div className={cls}>
      <div className="jhub-bubbleMeta">
        <span>{label}</span>
        {m.msgTime && <span>{m.msgTime}</span>}
        {m.source === 'manual' && <span>· 手动登记</span>}
      </div>
      <div className="jhub-bubbleBody">{m.content}</div>
    </div>
  )
}

function ManualThreadModal({ defaultJobId = '', jobs = [], onClose, runAction, busy }) {
  const [form, setForm] = useState({ platform: 'boss', contactName: '', company: '', jobTitle: '', jobId: defaultJobId, direction: 'in', content: '' })
  return (
    <Modal title="手动录入招聘方沟通" subtitle="适合记录电话/微信/线下面试通知或暂未采集到的 HR 回复" icon="message" onClose={onClose}
      footer={(
        <>
          <button type="button" className="jhub-btn" onClick={onClose}>取消</button>
          <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy || !form.content.trim()} onClick={() => runAction('录入会话', async () => {
            const r = await apiFetch('/inbox/threads/create', { method: 'POST', body: form })
            onClose(r.thread?.id || '')
            return '已写入聚合私信与对应时间线'
          })}>保存记录</button>
        </>
      )}>
      <div className="jhub-grid2">
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">平台</label>
          <select className="jhub-select" style={{ width: '100%' }} value={form.platform} onChange={e => setForm(f => ({ ...f, platform: e.target.value }))}>
            {PLATFORMS_SYNC.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">记录方向</label>
          <select className="jhub-select" style={{ width: '100%' }} value={form.direction} onChange={e => setForm(f => ({ ...f, direction: e.target.value }))}>
            <option value="in">HR / 对方发来的消息</option>
            <option value="out">我已经发出的话术（留痕）</option>
          </select>
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">联系人 / HR 称呼</label>
          <input className="jhub-input" style={{ width: '100%' }} value={form.contactName} onChange={e => setForm(f => ({ ...f, contactName: e.target.value }))} placeholder="如 李女士 / 张经理" />
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">公司</label>
          <input className="jhub-input" style={{ width: '100%' }} value={form.company} onChange={e => setForm(f => ({ ...f, company: e.target.value }))} />
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">职位</label>
          <input className="jhub-input" style={{ width: '100%' }} value={form.jobTitle} onChange={e => setForm(f => ({ ...f, jobTitle: e.target.value }))} placeholder="如 Java 后端开发工程师" />
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">直接关联库内岗位（可选，自动按公司+职位匹配）</label>
          <select className="jhub-select" style={{ width: '100%' }} value={form.jobId} onChange={e => setForm(f => ({ ...f, jobId: e.target.value }))}>
            <option value="">暂不指定（自动匹配）</option>
            {jobs.filter(j => j.status !== 'archived').slice(0, 120).map(j => <option key={j.id} value={j.id}>{j.company} · {j.title}</option>)}
          </select>
        </div>
      </div>
      <div className="jhub-fieldGroup">
        <label className="jhub-fieldLabel">消息原文</label>
        <textarea className="jhub-ta" rows={4} value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))} placeholder="粘贴 HR 回复原文或通话纪要…" />
      </div>
    </Modal>
  )
}

export function InboxHub({ data, runAction, busy, openSyncModal, setSelectedId, openWorkspace, initialThreadId, onConsumeInitialThread }) {
  const accounts = data.accounts || []
  const allThreads = data.inboxThreads || []
  const [selectedThreadId, setSelectedThreadId] = useState(initialThreadId || '')
  const [autoPicked, setAutoPicked] = useState(Boolean(initialThreadId))
  const [platformFilter, setPlatformFilter] = useState('')
  const [query, setQuery] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [sortBy, setSortBy] = useState('recent')
  const [editingAccount, setEditingAccount] = useState(null)
  const [accountModalOpen, setAccountModalOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [detail, setDetail] = useState({ thread: null, messages: [] })
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [draft, setDraft] = useState('')
  const [entryDir, setEntryDir] = useState('out')
  const [copiedTip, setCopiedTip] = useState('')

  useEffect(() => {
    if (initialThreadId) {
      setSelectedThreadId(initialThreadId)
      onConsumeInitialThread?.()
    }
  }, [initialThreadId, onConsumeInitialThread])

  const filtered = useMemo(() => {
    let list = allThreads.filter(t => {
      if (!inboxPlatformMatches(t.platform, platformFilter)) return false
      if (unreadOnly && !(t.unreadCount > 0)) return false
      if (query.trim()) {
        const q = query.trim().toLowerCase()
        return `${t.contactName} ${t.company} ${t.jobTitle} ${t.lastMessage} ${t.linkedJobTitle || ''}`.toLowerCase().includes(q)
      }
      return true
    })
    if (sortBy === 'unread') list = [...list].sort((a, b) => (b.unreadCount || 0) - (a.unreadCount || 0) || b.lastMessageTs - a.lastMessageTs)
    else list = [...list].sort((a, b) => (b.lastMessageTs || 0) - (a.lastMessageTs || 0))
    return list
  }, [allThreads, platformFilter, query, unreadOnly, sortBy])

  useEffect(() => {
    if (!selectedThreadId && !autoPicked && filtered.length) {
      setSelectedThreadId(filtered[0].id)
      setAutoPicked(true)
    }
  }, [selectedThreadId, autoPicked, filtered])

  const selectedMeta = allThreads.find(t => t.id === selectedThreadId) || null

  const loadDetail = useCallback(async (id) => {
    if (!id) { setDetail({ thread: null, messages: [] }); return }
    setDetailLoading(true)
    setDetailError('')
    try {
      const d = await apiFetch(`/inbox/messages?threadId=${encodeURIComponent(id)}`)
      setDetail(d)
    } catch (e) {
      setDetailError(e.message)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    loadDetail(selectedThreadId)
  }, [selectedThreadId, selectedMeta?.lastMessageTs, selectedMeta?.updateTime, loadDetail])

  useEffect(() => {
    setDraft('')
    setCopiedTip('')
  }, [selectedThreadId])

  const jobs = data.jobs || []
  const jobMap = useMemo(() => new Map(jobs.map(j => [j.id, j])), [jobs])
  const linkCandidates = useMemo(() => {
    const active = jobs.filter(j => j.status !== 'archived')
    if (!selectedMeta) return active.slice(0, 100)
    const cn = (selectedMeta.company || '').slice(0, 6)
    const preferred = active.filter(j => (cn && j.company.includes(cn)) || inboxPlatformMatches(j.platform, selectedMeta.platform))
    const rest = active.filter(j => !preferred.includes(j))
    return [...preferred, ...rest].slice(0, 140)
  }, [jobs, selectedMeta])

  const linkedJob = selectedMeta?.jobId ? jobMap.get(selectedMeta.jobId) : null
  const summary = data.inboxSummary || {}
  const byPlatform = summary.byPlatform || {}

  const openAccountUrl = (acc) => runAction('打开平台页面', () => apiFetch('/browser/open', { method: 'POST', body: { url: acc.messageUrl || HOME_URLS[acc.platform] || HOME_URLS.boss } }).then(() => '已在默认浏览器打开平台官方页面'))

  return (
    <div className="jhub-body">
      <div className="jhub-pageInner" style={{ maxWidth: 1280 }}>
        <div className="jhub-cardHead" style={{ marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>账号与私信联系聚合</div>
            <div className="jhub-muted">平台登录状态、未读角标与 HR 会话集中管理 · CUA Level-4 只读同步，绝不自动发消息或代点保存</div>
          </div>
          <span className="jhub-spacer" />
          <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => { setEditingAccount(null); setAccountModalOpen(true) }}><Icon name="plus" size={14} />新增账号槽位</button>
          <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => setManualOpen(true)}><Icon name="edit" size={14} />手动录入沟通</button>
          <button type="button" className="jhub-btn jhub-btn-primary" onClick={openSyncModal}><Icon name="sync" size={14} />CUA 同步引导与导入</button>
        </div>

        <div className="jhub-grid4">
          {PLATFORMS_SYNC.map(p => {
            const accs = accounts.filter(a => a.platform === p.key)
            const primary = accs.find(a => a.isDefault) || accs[0] || { platform: p.key, label: p.label }
            const extraCount = Math.max(0, accs.length - 1)
            const bp = byPlatform[p.key] || { threads: 0, unread: 0 }
            const tone = accountStatusTone(primary.status, primary.enabled !== false)
            return (
              <div key={p.key} className="jhub-card" style={{ marginBottom: 0 }}>
                <div className="jhub-row" style={{ justifyContent: 'space-between' }}>
                  <strong>{p.label}</strong>
                  <Badge tone={tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : tone === 'err' ? 'err' : ''}>
                    <span className={`jhub-dot jhub-dot-${tone}`} />{accountStatusLabel(primary.status, primary.enabled !== false)}
                  </Badge>
                </div>
                <div className="jhub-muted" style={{ marginTop: 8 }}>
                  {primary.label || `${p.label}主账号`}{primary.accountName ? ` · ${primary.accountName}` : ''}
                </div>
                <div className="jhub-row" style={{ marginTop: 6, fontSize: 12 }}>
                  <span className={bp.unread ? 'jhub-warn' : 'jhub-muted'}>聚合会话 {bp.threads} · 未读 {bp.unread}</span>
                  <span className="jhub-tertiary">账号角标 {primary.unreadCount || 0}</span>
                </div>
                <div className="jhub-tertiary" style={{ marginTop: 4 }}>
                  {primary.lastCheckTime ? `检测于 ${fmtTime(primary.lastCheckTime)}` : '尚未通过 CUA 实测（可点编辑手动校准状态）'}
                  {extraCount > 0 ? ` · 另有 ${extraCount} 个子账号` : ''}
                </div>
                <div className="jhub-row" style={{ marginTop: 10 }}>
                  <button type="button" className="jhub-btn" onClick={() => { setEditingAccount(primary.id ? primary : { platform: p.key }); setAccountModalOpen(true) }}><Icon name="settings" size={13} />管理</button>
                  <button type="button" className="jhub-btn jhub-btn-ghost" title="在系统默认浏览器打开平台；自动同步只读取 Edge 标签页" disabled={!!busy} onClick={() => openAccountUrl(primary)}>默认浏览器打开<Icon name="external" size={12} /></button>
                  {extraCount > 0 && (
                    <select className="jhub-select" style={{ height: 26, fontSize: 11, maxWidth: 130 }} value="" onChange={e => {
                      const sub = accs.find(a => a.id === e.target.value)
                      if (sub) { setEditingAccount(sub); setAccountModalOpen(true) }
                    }}>
                      <option value="">子账号…</option>
                      {accs.filter(a => !a.isDefault).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <div className="jhub-workspace" style={{ marginTop: 14, border: '.5px solid var(--dsw-alias-border-l1)', borderRadius: 'var(--dsw-radius-lg,10px)', overflow: 'hidden', minHeight: 540, height: 'calc(100vh - 420px)', maxHeight: 860 }} data-selected={selectedMeta ? 'true' : 'false'}>
          <div className="jhub-list">
            <div className="jhub-listHeader">
              <h3 className="jhub-listTitle">会话列表 <span className="jhub-sectionCount">{filtered.length}</span></h3>
              <label className="jhub-check" title="只显示未读会话"><input type="checkbox" checked={unreadOnly} onChange={e => setUnreadOnly(e.target.checked)} />未读</label>
            </div>
            <div className="jhub-search">
              <input className="jhub-input" style={{ width: '100%' }} placeholder="搜索公司 / HR / 职位 / 消息…" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <div className="jhub-filterRow">
              <select className="jhub-select" style={{ flex: 1 }} value={platformFilter} onChange={e => setPlatformFilter(e.target.value)}>
                <option value="">全部平台</option>
                {PLATFORMS_SYNC.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
              <select className="jhub-select" style={{ flex: 1 }} value={sortBy} onChange={e => setSortBy(e.target.value)}>
                <option value="recent">按最近消息</option>
                <option value="unread">未读优先</option>
              </select>
            </div>
            <div className="jhub-listBody">
              {!filtered.length && (
                <div className="jhub-muted" style={{ padding: 14 }}>
                  暂无聚合会话。点击右上角「CUA 同步引导与导入」拉取已登录平台的私信列表，或点「手动录入沟通」先记录一条。
                </div>
              )}
              {filtered.map(t => (
                <button key={t.id} type="button" className="jhub-item" aria-current={selectedThreadId === t.id ? 'true' : 'false'} onClick={() => setSelectedThreadId(t.id)}>
                  <div className="jhub-itemText">
                    <div className="jhub-row" style={{ flexWrap: 'nowrap', justifyContent: 'space-between' }}>
                      <strong className="jhub-ellipsis" style={{ fontSize: 12.5 }}>{t.contactName || t.company || '未知联系人'}</strong>
                      <span className="jhub-row" style={{ flex: 'none', gap: 5 }}>
                        <span className="jhub-tertiary">{t.lastMessageAt || (t.lastMessageTs ? fmtTime(t.lastMessageTs).slice(5, 16) : '')}</span>
                        {t.unreadCount > 0 && <Badge tone="err">{t.unreadCount > 99 ? '99+' : t.unreadCount}</Badge>}
                      </span>
                    </div>
                    <div className="jhub-itemMeta">
                      <span className="jhub-badge">{platformLabel(t.platform)}</span>
                      <span className="jhub-ellipsis" style={{ flex: 1 }}>{t.jobTitle || t.company || '-'}</span>
                      {t.jobId && <span className="jhub-ok" title="已关联岗位库"><Icon name="link" size={12} /></span>}
                    </div>
                    <div className="jhub-itemPreview jhub-ellipsis" style={{ WebkitLineClamp: 1 }} title={t.lastMessage || ''}>{t.lastMessage || '（无预览文本）'}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {!selectedMeta ? (
            <div className="jhub-detail jhub-placeholder">
              <div>
                <p style={{ fontSize: 15, fontWeight: 600 }}>选择一个私信会话查看详情</p>
                <p className="jhub-muted">可关联到岗位库中的具体岗位，复制或润色回复草稿，再到平台由你本人发送。</p>
              </div>
            </div>
          ) : (
            <div className="jhub-detail">
              <div className="jhub-detailHead" style={{ borderBottom: '.5px solid var(--dsw-alias-border-l1)', paddingBottom: 10 }}>
                <div className="jhub-row">
                  <button type="button" className="jhub-btn jhub-iconbtn jhub-mobileOnly" title="返回列表" onClick={() => { setAutoPicked(true); setSelectedThreadId('') }}><Icon name="back" size={16} /></button>
                  <strong style={{ fontSize: 15 }}>{selectedMeta.contactName || '会话详情'}</strong>
                  <span className="jhub-badge">{platformLabel(selectedMeta.platform)}</span>
                  {selectedMeta.unreadCount > 0 && <Badge tone="err">{selectedMeta.unreadCount} 条未读</Badge>}
                  {selectedMeta.company && <span className="jhub-muted">{selectedMeta.company}</span>}
                  <span className="jhub-spacer" />
                  {selectedMeta.unreadCount > 0 && (
                    <button type="button" className="jhub-btn" disabled={!!busy} title="只清除面板角标，不改变网页状态" onClick={() => runAction('本地标记已读', () => apiFetch('/inbox/read-local', { method: 'POST', body: { threadId: selectedMeta.id } }))}>本地标为已读</button>
                  )}
                  <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('刷新会话', () => loadDetail(selectedMeta.id).then(() => '会话记录已刷新'))}><Icon name="refresh" size={13} /></button>
                </div>
                <div className="jhub-row" style={{ marginTop: 8 }}>
                  <span className="jhub-muted">岗位关联：</span>
                  <select className="jhub-select" style={{ minWidth: 220, maxWidth: '100%', flex: 1 }} value={selectedMeta.jobId || ''} disabled={!!busy}
                    onChange={e => runAction('关联岗位', async () => { await apiFetch('/inbox/link-job', { method: 'POST', body: { threadId: selectedMeta.id, jobId: e.target.value } }); await loadDetail(selectedMeta.id); return e.target.value ? '已关联到岗位库（后续同步不会覆盖手动关联）' : '已取消岗位关联' })}>
                    <option value="">未关联（按公司/职位自动匹配）</option>
                    {linkCandidates.map(j => <option key={j.id} value={j.id}>{j.company || '-'} · {j.title}（{platformLabel(j.platform)}）</option>)}
                  </select>
                  {linkedJob && <button type="button" className="jhub-btn jhub-btn-primary" onClick={() => { setSelectedId(linkedJob.id); openWorkspace() }}>查看岗位详情</button>}
                </div>
              </div>

              <div className="jhub-detailBody">
                {detailError && <div className="jhub-banner jhub-banner-err" style={{ margin: '0 0 10px' }}><span className="jhub-bannerText">{detailError}</span></div>}
                <div className="jhub-card">
                  <div className="jhub-cardHead">
                    <span className="jhub-cardTitle">{detail.thread?.jobTitle || selectedMeta.jobTitle || '沟通记录'}</span>
                    {detail.thread?.lastMessageAt && <span className="jhub-muted">最近消息：{detail.thread.lastMessageAt}</span>}
                    <span className="jhub-spacer" />
                    {selectedMeta.jobUrl && <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('打开岗位链接', () => apiFetch('/browser/open', { method: 'POST', body: { url: selectedMeta.jobUrl } }))}>打开岗位链接<Icon name="external" size={12} /></button>}
                    <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('打开平台会话页', () => {
                      const acc = accounts.find(a => a.id === selectedMeta.accountId) || accounts.find(a => a.platform === selectedMeta.platform)
                      return apiFetch('/browser/open', { method: 'POST', body: { url: acc?.messageUrl || HOME_URLS[selectedMeta.platform] || HOME_URLS.boss } })
                    })} title="在系统默认浏览器打开该平台消息中心入口（不自动点击具体会话，请手动点进当前联系人）">默认浏览器打开消息中心</button>
                  </div>
                  {detailLoading && <div className="jhub-muted">加载消息中…</div>}
                  <div className="jhub-chatStream">
                    {!detailLoading && !(detail.messages || []).length && <div className="jhub-muted">该会话暂未同步到具体气泡，仅记录了列表预览；也可在下方手动登记最新进展。</div>}
                    {(detail.messages || []).map(m => <MessageBubble key={m.id} m={m} />)}
                  </div>
                </div>

                <div className="jhub-card">
                  <div className="jhub-cardHead">
                    <span className="jhub-cardTitle">回复辅助与本地留痕</span>
                    <span className="jhub-muted">所有消息均需你在浏览器亲自发送</span>
                    <span className="jhub-spacer" />
                    <select className="jhub-select" value={entryDir} onChange={e => setEntryDir(e.target.value)}>
                      <option value="out">起草我方回复</option>
                      <option value="in">录入 HR 新回复</option>
                    </select>
                  </div>
                  <textarea className="jhub-ta" rows={3} value={draft} onChange={e => setDraft(e.target.value)}
                    placeholder={entryDir === 'out' ? '输入或润色给 HR 的回复草稿…' : '粘贴 HR 刚发来的回复原文，登记到本地会话…'} />
                  <div className="jhub-row" style={{ marginTop: 8 }}>
                    {entryDir === 'out' ? (
                      <>
                        <button type="button" className="jhub-btn" disabled={!!busy || !draft.trim()} onClick={() => runAction('AI 润色回复', async () => {
                          const r = await apiFetch('/ai/polish-message', { method: 'POST', body: { jobId: selectedMeta.jobId || '', draft, contextJob: { title: selectedMeta.jobTitle, company: selectedMeta.company } } }, { timeoutMs: 90000 })
                          setDraft(r.text)
                          return '本地模型已润色（发送前请核对事实与措辞）'
                        }, { timeoutMs: 100000 })}>本地 AI 润色</button>
                        <button type="button" className="jhub-btn" onClick={async () => { const ok = await copyText(draft); setCopiedTip(ok ? '已复制话术，去平台会话粘贴' : '复制失败'); setTimeout(() => setCopiedTip(''), 2500) }}><Icon name="copy" size={13} />{copiedTip && copiedTip.startsWith('已复制') ? copiedTip : '复制话术'}</button>
                        {selectedMeta.jobId && (
                          <button type="button" className="jhub-btn" disabled={!!busy || !draft.trim()} onClick={() => runAction('创建审批草稿', () => apiFetch('/tasks', { method: 'POST', body: { jobId: selectedMeta.jobId, greeting: draft } }).then(r => r.created ? '已生成待确认任务，请到「审批」视图批准演练' : '该岗位已有进行中的审批任务'))}>加入审批队列</button>
                        )}
                        <span className="jhub-spacer" />
                        <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy || !draft.trim()} onClick={() => runAction('登记已人工发送', async () => {
                          await apiFetch('/inbox/messages/add', { method: 'POST', body: { threadId: selectedMeta.id, direction: 'out', content: draft } })
                          setDraft('')
                          await loadDetail(selectedMeta.id)
                          return '已按「我已在平台人工发送」登记到本地时间线'
                        })}>我已人工发送，登记</button>
                      </>
                    ) : (
                      <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy || !draft.trim()} onClick={() => runAction('登记 HR 回复', async () => {
                        await apiFetch('/inbox/messages/add', { method: 'POST', body: { threadId: selectedMeta.id, direction: 'in', content: draft } })
                        setDraft('')
                        await loadDetail(selectedMeta.id)
                        return 'HR 回复已登记到本地会话记录'
                      })}>登记到会话记录</button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {accountModalOpen && (
        <AccountEditModal
          account={editingAccount}
          initialPlatform={platformFilter || 'boss'}
          busy={busy}
          runAction={runAction}
          onClose={() => { setAccountModalOpen(false); setEditingAccount(null) }}
        />
      )}
      {manualOpen && (
        <ManualThreadModal jobs={jobs} busy={busy} runAction={runAction} onClose={(newId) => {
          setManualOpen(false)
          if (newId) setSelectedThreadId(newId)
        }} />
      )}
    </div>
  )
}
