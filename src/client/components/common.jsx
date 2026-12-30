import React, { useEffect, useState } from 'react'
import { Icon } from '../icons.jsx'
import { apiFetch, PLATFORMS_SYNC, copyText } from '../api.js'

export function Badge({ tone = '', children, className = '', title = '' }) {
  const map = { ok: 'jhub-badge-ok', warn: 'jhub-badge-warn', err: 'jhub-badge-err', brand: 'jhub-badge-brand' }
  return <span className={`jhub-badge ${map[tone] || ''} ${className}`} title={title || undefined}>{children}</span>
}

export function Modal({ title, subtitle, onClose, children, footer, icon = 'folder' }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="jhub-modalBackdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="jhub-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="jhub-modalHead">
          <Icon name={icon} size={18} className="jhub-muted" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{title}</div>
            {subtitle && <div className="jhub-muted">{subtitle}</div>}
          </div>
          <button type="button" className="jhub-btn jhub-iconbtn" aria-label="关闭" onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
        <div className="jhub-modalBody">{children}</div>
        {footer && <div className="jhub-modalFoot">{footer}</div>}
      </div>
    </div>
  )
}

const HOME_URLS = {
  boss: 'https://www.zhipin.com/web/geek/jobs',
  job51: 'https://we.51job.com/pc/search',
  zhilian: 'https://www.zhaopin.com/',
  liepin: 'https://www.liepin.com/',
}

export function AccountEditModal({ account, initialPlatform = 'boss', onClose, runAction, busy }) {
  const isNew = !account?.id
  const a = account || {}
  const [form, setForm] = useState({
    platform: a.platform || initialPlatform,
    label: a.label || '',
    accountName: a.accountName || '',
    status: a.status || 'unknown',
    enabled: a.enabled !== false,
    messageUrl: a.messageUrl || '',
    note: a.note || '',
  })
  const meta = PLATFORMS_SYNC.find(p => p.key === form.platform) || PLATFORMS_SYNC[0]
  const save = () => runAction('保存账号', async () => {
    await apiFetch('/accounts/save', {
      method: 'POST',
      body: { account: { ...(account?.id ? { id: account.id } : {}), ...form } },
    })
    onClose()
    return `账号「${form.label || meta.label}」已保存`
  })

  return (
    <Modal title={isNew ? '添加平台账号' : `编辑账号 · ${meta.label}`} subtitle="只保存平台标签、昵称与消息页配置，不保存密码或 Cookie" icon="user" onClose={onClose}
      footer={(
        <>
          {!isNew && !a.isDefault && (
            <button type="button" className="jhub-btn jhub-btn-danger" style={{ marginRight: 'auto' }} disabled={!!busy}
              onClick={() => { if (window.confirm('确定删除这个自定义账号槽位？已同步的历史会话记录不会删除。')) runAction('删除账号', async () => { await apiFetch('/accounts/delete', { method: 'POST', body: { id: a.id } }); onClose(); return '已删除自定义账号槽位' }) }}>删除槽位</button>
          )}
          <button type="button" className="jhub-btn" onClick={onClose}>取消</button>
          <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={save}>保存</button>
        </>
      )}>
      <div className="jhub-grid2">
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">所属平台</label>
          <select className="jhub-select" style={{ width: '100%' }} value={form.platform} disabled={!isNew} onChange={e => {
            const p = e.target.value
            setForm(f => ({ ...f, platform: p, messageUrl: f.messageUrl || HOME_URLS[p] || '' }))
          }}>
            {PLATFORMS_SYNC.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">账号备注标签（用于区分多账号）</label>
          <input className="jhub-input" style={{ width: '100%' }} placeholder={`如 ${meta.label}主账号`} value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} />
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">平台昵称 / 显示名（可留空由 CUA 识别）</label>
          <input className="jhub-input" style={{ width: '100%' }} value={form.accountName} onChange={e => setForm(f => ({ ...f, accountName: e.target.value }))} />
        </div>
        <div className="jhub-fieldGroup">
          <label className="jhub-fieldLabel">手动校准登录状态</label>
          <select className="jhub-select" style={{ width: '100%' }} value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
            <option value="unknown">未检测</option>
            <option value="online">在线正常</option>
            <option value="logged_out">未登录/已失效</option>
            <option value="risk">风控验证中（待人工处理）</option>
          </select>
        </div>
      </div>
      <div className="jhub-fieldGroup">
        <label className="jhub-fieldLabel">消息/沟通页官方链接（仅允许 {meta.key === 'job51' ? '51job.com' : meta.key === 'boss' ? 'zhipin.com' : meta.key === 'zhilian' ? 'zhaopin.com' : 'liepin.com'} 域名）</label>
        <input className="jhub-input" style={{ width: '100%' }} value={form.messageUrl} onChange={e => setForm(f => ({ ...f, messageUrl: e.target.value }))} placeholder={HOME_URLS[form.platform]} />
      </div>
      <div className="jhub-fieldGroup">
        <label className="jhub-fieldLabel">内部备注（仅本机 SQLite 保存）</label>
        <textarea className="jhub-ta" rows={3} value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} placeholder="如：主投 Agent 方向账号 / 绑定手机号尾号…" />
      </div>
      <label className="jhub-check"><input type="checkbox" checked={form.enabled} onChange={e => setForm(f => ({ ...f, enabled: e.target.checked }))} /> 启用该账号参与状态与私信同步</label>
      <div className="jhub-tertiary" style={{ marginTop: 10 }}>登录、密码、短信验证码与滑块验证永远由你本人在浏览器完成；插件不会读取或存储任何 Cookie、密码。</div>
    </Modal>
  )
}

export function buildInboxPrompt(mode = 'inbox', moduleUrl = '') {
  const plats = ['boss', 'job51', 'zhilian', 'liepin']
  const platsJs = JSON.stringify(plats)
  const importTarget = moduleUrl || 'dsh-job-hub/lib/cua-live-loop.js'
  return [
    `请加载 job-hub 与 computer-use 技能后，用 CUA 隔离新窗口同步我的招聘平台账号${mode === 'inbox' ? '与私信列表' : '登录状态'}（默认 CUA 通道，mode: "${mode}"，平台 ${platsJs}；不碰我现有窗口的标签，完成后自动关闭隔离窗口）。`,
    '在具备独立 cua_run_code 工具的会话（如 standard 传统模式；ptc 智能体模式的 tools.cua 是单步 RPC 不支持本脚本）中用 cua_run_code 执行以下代码（树只在 CUA 本地解析，只回传增量/计数摘要，不要把原始无障碍树或聊天全文贴回对话）：',
    `const mod = await import(${JSON.stringify(importTarget)} + '?v=' + Date.now())`,
    `const r = await mod.captureAccountsAndInboxViaCua(cua, { mode: '${mode}', platforms: ${platsJs} })`,
    `inspect(r)`,
    '跑完只需告诉我返回的紧凑摘要（各平台账号状态与 threadCount）；同步包会自动写入 ~/.dsh/tmp/job-hub-inbox-*.json 并被求职聚合面板自动导入。绝不触发登录、验证码、点击会话或发送消息；遇到滑块/安全验证立即停止。',
  ].join('\n')
}

export function SyncInboxModal({ data, onClose, runAction, busy }) {
  const [mode, setMode] = useState('inbox')
  const [status, setStatus] = useState(null)
  const [copied, setCopied] = useState('')

  useEffect(() => {
    let alive = true
    const refreshStatus = () => apiFetch('/inbox/status').then(s => { if (alive) setStatus(s) }).catch(() => {})
    refreshStatus()
    const timer = setInterval(refreshStatus, 10000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  const pkgs = data.inboxPackages || []
  const latestPending = pkgs.find(p => !p.imported) || pkgs[0]

  return (
    <Modal title="同步平台账号与私信（DSH 原生 CUA 只读）" subtitle="替代旧版 WebBridge 顶栏检查：日常通道直接复用 DSH 自动电脑操作，零 Cookie 导出" icon="sync" onClose={onClose}
      footer={(
        <>
          <button type="button" className="jhub-btn" onClick={onClose}>关闭</button>
          <button type="button" className="jhub-btn" disabled={!!busy || !latestPending}
            onClick={() => runAction('导入同步包', async () => {
              const r = await apiFetch('/inbox/import-package', { method: 'POST', body: { fileName: latestPending.fileName } })
              if (r.kind === 'fill-results') return `已导入 CUA 填入结果包：${r.result.resultsUpserted} 条记录（请到「简历与模板」查看状态与截图）`
              return `已导入 ${r.fileName}：新增会话 ${r.result.threadsCreated}、更新 ${r.result.threadsUpdated}、新消息 ${r.result.messagesInserted}、自动关联岗位 ${r.result.autoLinked}`
            })}>立即导入最新同步包</button>
          <button type="button" className="jhub-btn jhub-btn-primary" onClick={async () => {
            const st = status?.cuaModuleUrl ? status : await apiFetch('/inbox/status').catch(() => null)
            const ok = st?.cuaModuleUrl ? await copyText(buildInboxPrompt(mode, st.cuaModuleUrl)) : false
            setCopied(ok ? mode : 'err')
            if (ok) setTimeout(() => setCopied(''), 3000)
          }}>{copied && copied !== 'err' ? '✓ 已复制同步指令' : '复制 CUA 同步指令'}</button>
        </>
      )}>
      <div className="jhub-grid2" style={{ marginBottom: 12 }}>
        <div className="jhub-subcard" style={{ marginTop: 0, cursor: 'pointer' }} title="点击重新检测 Edge 运行状态" onClick={() => apiFetch('/inbox/status').then(setStatus).catch(() => {})}>
          <div className="jhub-muted">桌面 Edge 浏览器</div>
          <div className="jhub-row" style={{ marginTop: 4 }}>
            <span className={`jhub-dot ${status ? (status.edgeRunning ? 'jhub-dot-ok' : 'jhub-dot-warn') : ''}`} />
            <strong>{status ? (status.edgeRunning ? '正在运行' : '未检测到运行') : '检测中…'}</strong>
            <span className="jhub-tertiary">点击刷新</span>
          </div>
        </div>
        <div className="jhub-subcard" style={{ marginTop: 0 }}>
          <div className="jhub-muted">自动检测并导入同步包</div>
          <div style={{ marginTop: 4 }}><Badge tone="ok">已开启 · 数秒级入库</Badge></div>
        </div>
        <div className="jhub-subcard" style={{ marginTop: 0 }}>
          <div className="jhub-muted">当前在线平台账号</div>
          <div style={{ marginTop: 4 }}><strong>{data.inboxSummary?.onlineAccounts || 0} / {data.inboxSummary?.totalAccounts || 0}</strong></div>
        </div>
        <div className="jhub-subcard" style={{ marginTop: 0 }}>
          <div className="jhub-muted">聚合会话 / 未读</div>
          <div style={{ marginTop: 4 }}><strong>{data.inboxSummary?.totalThreads || 0}</strong> <span className="jhub-muted">会话 ·</span> <span className="jhub-warn">{data.inboxSummary?.unreadTotal || 0} 未读</span></div>
        </div>
      </div>

      <div className="jhub-card" style={{ marginBottom: 12 }}>
        <div className="jhub-cardHead">
          <span className="jhub-cardTitle">同步模式</span>
          <label className="jhub-check"><input type="radio" name="syncMode" checked={mode === 'inbox'} onChange={() => setMode('inbox')} /> 账号 + 私信会话列表</label>
          <label className="jhub-check"><input type="radio" name="syncMode" checked={mode === 'accounts'} onChange={() => setMode('accounts')} /> 仅检测已打开标签的账号登录态（零导航）</label>
        </div>
        <ol className="jhub-stepList" style={{ fontSize: 13 }}>
          <li><strong>先人工准备：</strong>手动打开 Edge，并登录你需要同步的平台（Boss / 51job / 智联 / 猎聘）。登录、短信验证码与滑块只能你本人完成；采集器若发现 Edge 未运行会安全退出，绝不自启浏览器。</li>
          <li><strong>交给 DSH CUA 执行：</strong>点击下方「复制 CUA 同步指令」粘贴到任意支持电脑操作的 DSH 会话发送（或者让助手直接运行 `captureInboxViaCua`）。后台 Level-4 操作，不抢鼠标焦点。</li>
          <li><strong>自动入库：</strong>采集器将紧凑结果写入 `~/.dsh/tmp/job-hub-inbox-*.json`；求职面板每次刷新会自动检测新文件并去重入库，无需把聊天记录贴进模型上下文。</li>
        </ol>
      </div>

      <div className="jhub-card" style={{ marginBottom: 12 }}>
        <div className="jhub-cardTitle" style={{ marginBottom: 6 }}>本地检测到的同步包（最多显示 10 个）</div>
        {!pkgs.length && <div className="jhub-muted">暂未发现 `job-hub-inbox-*.json`。完成一次 CUA 同步后这里会自动出现记录。</div>}
        {pkgs.map(p => (
          <div key={p.fileName} className="jhub-row" style={{ padding: '6px 0', borderBottom: '.5px solid var(--dsw-alias-border-l1)' }}>
            <Badge tone={p.failed ? 'err' : p.imported ? 'ok' : 'brand'} title={p.failed ? '自动导入曾失败；点右侧「导入」重试并在弹窗下方查看具体错误原因，审计日志亦已记录' : ''}>{p.failed ? '导入失败' : p.imported ? '已自动导入' : '待导入'}</Badge>
            <span className="jhub-mono" style={{ flex: 1, minWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.fileName}</span>
            <span className="jhub-muted">{Math.max(1, Math.round(p.size / 1024))} KB</span>
            {(!p.imported || p.failed) && (
              <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('导入同步包', async () => {
                const r = await apiFetch('/inbox/import-package', { method: 'POST', body: { fileName: p.fileName } })
                return `已导入 ${p.fileName}：会话 +${r.result.threadsCreated} / 更新 ${r.result.threadsUpdated}`
              })}>导入</button>
            )}
          </div>
        ))}
      </div>

      <div className="jhub-muted" style={{ lineHeight: 1.7 }}>
        <div style={{ marginBottom: 4 }}>边界与风控说明：</div>
        <ul className="jhub-mdList" style={{ margin: '2px 0 0' }}>
          <li>列表同步只读取屏幕上可见的会话卡片（联系人、公司、职位、最近一条预览与未读数），不逐个点开会话，因此<strong>不会替你标记网页私信为已读</strong>。</li>
          <li>「本地标为已读」只清除插件面板上的未读角标，不改变平台网页状态；所有回复均在浏览器由你本人点击发送。</li>
          <li>采集器不读取 Cookie/密码，不点击「立即沟通/投递」，遇到滑块或安全验证立即停止并把账号标为「风控验证中」（2 小时内请人工处理）。</li>
        </ul>
      </div>
    </Modal>
  )
}
