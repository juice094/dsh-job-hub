import React, { useState } from 'react'
import { apiFetch, fmtTime, taskStatusLabel } from '../api.js'

export function ReviewQueue({ data, runAction, busy }) {
  const [drafts, setDrafts] = useState({})
  const ex = data.executor || {}
  const tasks = data.tasks || []
  const openTasks = tasks.filter(t => ['pending', 'approved', 'running'].includes(t.status))
  const recentTasks = tasks.filter(t => !['pending', 'approved', 'running'].includes(t.status))

  const decide = (task, decision) => runAction('提交审批', () =>
    apiFetch('/tasks/decide', { method: 'POST', body: { taskId: task.id, decision, greeting: drafts[task.id] ?? task.greeting } }))

  const approveAndRun = (task) => runAction('批准并执行中', async () => {
    await apiFetch('/tasks/decide', { method: 'POST', body: { taskId: task.id, decision: 'approve', greeting: drafts[task.id] ?? task.greeting } })
    const r = await apiFetch('/tasks/run', { method: 'POST', body: { taskId: task.id } }, { timeoutMs: 180000 })
    return r.ran ? `执行结束：${taskStatusLabel(r.task.status)}（${r.mode === 'dry_run' ? 'DRY_RUN 模拟，未触浏览器' : 'LIVE 已在发送前停住'}）` : (r.message || `未执行：${r.reason}`)
  }, { timeoutMs: 180000 })

  const runExisting = (task) => runAction('执行已批准任务中', async () => {
    const r = await apiFetch('/tasks/run', { method: 'POST', body: { taskId: task.id } }, { timeoutMs: 180000 })
    return r.ran ? `执行结束：${taskStatusLabel(r.task.status)}（${r.mode === 'dry_run' ? 'DRY_RUN 模拟' : 'LIVE'}）` : (r.message || `未执行：${r.reason}`)
  }, { timeoutMs: 180000 })

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
      <div style={{ maxWidth: 1000, margin: '0 auto' }}>
        <div className="jhub-card">
          <div className="jhub-row">
            <strong>待确认沟通任务队列（{openTasks.length}）</strong>
            <span className="jhub-muted">只有这里（你的浏览器会话）能批准/拒绝；Agent 只能建 pending 草稿与急停。</span>
            <span className="jhub-spacer" />
            <button className="jhub-btn" disabled={!!busy || openTasks.length === 0} onClick={() => runAction('取消待办', () => apiFetch('/tasks/cancel-pending', { method: 'POST', body: {} }))}>取消全部待审批</button>
          </div>
          {openTasks.length === 0 && <div className="jhub-muted" style={{ marginTop: 8 }}>当前没有待确认任务。可在工作台岗位详情「在线交流」直接预填草稿，或让 Agent 用 job_enqueue 建任务在这里统一审批。</div>}
          {openTasks.map(task => (
            <div key={task.id} className="jhub-subcard">
              <div className="jhub-row">
                <span className={`jhub-badge ${task.status === 'approved' ? 'jhub-ok' : ''}`}>{taskStatusLabel(task.status)}</span>
                <span className="jhub-badge">{ex.dryRun ? '当前全局 DRY_RUN（模拟）' : '当前全局 LIVE（停在发送前）'}</span>
                {task.jobUrl && <a className="jhub-link" href={task.jobUrl} target="_blank" rel="noopener noreferrer"><strong>{task.jobTitle || task.jobId}</strong></a>}
                <span className="jhub-muted">{task.jobCompany || ''} · {fmtTime(task.createTime)}</span>
              </div>
              <textarea className="jhub-ta" style={{ marginTop: 8 }} value={drafts[task.id] ?? task.greeting} onChange={e => setDrafts(d => ({ ...d, [task.id]: e.target.value }))} />
              <div className="jhub-row" style={{ marginTop: 8 }}>
                {task.status === 'pending' && (
                  <>
                    <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => approveAndRun(task)}>批准并执行</button>
                    <button className="jhub-btn" disabled={!!busy} onClick={() => decide(task, 'approve')}>仅批准</button>
                    <button className="jhub-btn jhub-btn-danger" disabled={!!busy} onClick={() => decide(task, 'reject')}>拒绝</button>
                  </>
                )}
                {task.status === 'approved' && (
                  <>
                    <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runExisting(task)}>立即执行（{ex.dryRun ? 'DRY_RUN 模拟' : 'LIVE 停在发送前'}）</button>
                    <button className="jhub-btn jhub-btn-danger" disabled={!!busy} onClick={() => decide(task, 'reject')}>改为拒绝</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="jhub-card">
          <strong>最近执行与历史记录（{recentTasks.length}）</strong>
          {recentTasks.map(task => (
            <div key={task.id} className="jhub-subcard">
              <div className="jhub-row">
                <span className={`jhub-badge ${task.status === 'succeeded' ? 'jhub-ok' : task.status === 'failed' ? 'jhub-err' : ''}`}>{taskStatusLabel(task.status)}</span>
                <span className="jhub-badge">{task.mode === 'live' ? 'LIVE' : 'DRY_RUN'}</span>
                <span>{task.jobTitle || task.jobId}</span>
                <span className="jhub-muted">{task.jobCompany || ''} · {fmtTime(task.updateTime)}</span>
              </div>
              {task.result?.simulated && <div className="jhub-muted" style={{ marginTop: 4 }}>模拟执行完成，未触碰浏览器；步骤：{(task.result.steps || []).join(' → ')}</div>}
              {task.result && !task.result.simulated && task.status === 'succeeded' && (
                <div className="jhub-muted" style={{ marginTop: 4 }}>已在发送前停住 · 话术填入：{task.result.greetingFilled ? '成功' : '未填入（请查看截图手动操作）'}</div>
              )}
              {task.result?.error && <div className="jhub-err" style={{ marginTop: 4 }}>原因：{task.result.error}</div>}
              {task.result?.screenshotPath && (
                <a href={`/api/dsh-job-hub/screenshot?taskId=${encodeURIComponent(task.id)}`} target="_blank" rel="noopener noreferrer">
                  <img className="jhub-img" src={`/api/dsh-job-hub/screenshot?taskId=${encodeURIComponent(task.id)}`} alt="执行后截图证据" loading="lazy" />
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
