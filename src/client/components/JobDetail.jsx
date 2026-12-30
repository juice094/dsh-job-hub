import React, { useState } from 'react'
import { apiFetch, fmtTime, fmtK, fmtWan, defaultGreeting, taskStatusLabel, TRACK_LABEL, PLATFORMS_SYNC, platformLabel } from '../api.js'
import { Icon } from '../icons.jsx'
import { cleanSalaryText, jobSalaryText } from '../job-filters.js'
export function DeadlineText({ days, deadline }) {
  if (!deadline) return <span className="jhub-muted">-</span>
  if (days === null || days === undefined) return <span className="jhub-muted">{deadline}</span>
  if (days < 0) return <span className="jhub-muted">已过期 {-days} 天</span>
  if (days < 30) return <span className="jhub-err" style={{ fontWeight: 600 }}>仅剩 {days} 天</span>
  return <span>剩余 {days} 天</span>
}

function AnnualBar({ job }) {
  if (job.payMin === null || job.payMin === undefined) return null
  const months = job.months || 12
  const maxV = (job.payMax || job.payMin) * months * 1.25 || 1
  const basePct = ((job.payMax || job.payMin) * 12 / maxV) * 100
  const extraPct = Math.max(0, ((job.payMax - job.payMin * 0) * months - (job.payMax || 0) * 12) / maxV) * 100
  return (
    <div>
      <div className="jhub-barLabel"><span>年薪分期结构（12薪常规 + 额外期数）</span><span>{job.payMin}–{job.payMax}k × {months}薪 = <b>{fmtWan(job.economics.annualMinWan)} ~ {fmtWan(job.economics.annualMaxWan)}</b></span></div>
      <div className="jhub-barTrack">
        <div className="jhub-barFill" style={{ width: `${Math.min(100, basePct)}%`, background: '#60a5fa' }} />
        <div className="jhub-barFill" style={{ width: `${Math.min(100 - basePct, extraPct)}%`, background: '#f59e0b' }} />
      </div>
      <div className="jhub-muted">蓝色 = 12 个月常规（{fmtK((job.payMax || job.payMin) * 12)}） · 橙色 = 第 13 薪起额外部分 · 为月薪估算，未扣五险一金与个税</div>
    </div>
  )
}

function OverviewTab({ job, data, runAction, busy, onSaveSkills, onEnrichDetail, enriching }) {
  const [note, setNote] = useState(job.note || '')
  const e = job.economics || {}
  const cl = job.checklist || { items: [], rate: 0, hitCount: 0, jdSkillCount: 0 }
  const r = job.rank || { breakdown: {}, overall: 0 }
  return (
    <>
      <div className="jhub-grid4">
        <div className="jhub-metric">
          <div className="jhub-metricLabel">综合排名分 {job.rankPos ? `（当前库 #${job.rankPos}）` : ''}</div>
          <div className="jhub-metricVal">{r.overall}<span className="jhub-muted" style={{ fontSize: 12, fontWeight: 400 }}> /100</span></div>
          <div className="jhub-muted">关键词粗筛分 {job.score}</div>
        </div>
        <div className="jhub-metric">
          <div className="jhub-metricLabel">{job.skillMatch && job.skillMatch.proficiencyRate !== null ? '技术匹配（熟练度加权）' : '技术匹配（条目命中率）'}</div>
          <div className="jhub-metricVal">{job.skillMatch && job.skillMatch.proficiencyRate !== null ? `${job.skillMatch.proficiencyRate}%` : `${cl.rate}%`}</div>
          <div className="jhub-muted">条目命中 {cl.hitCount}/{cl.jdSkillCount} 项 · 语义分 {job.semanticScore !== null && job.semanticScore !== undefined ? `${Math.round(job.semanticScore)}` : '未算'}</div>
        </div>
        <div className="jhub-metric">
          <div className="jhub-metricLabel">年薪区间（{job.months || 12}薪）</div>
          <div className="jhub-metricVal" style={{ fontSize: 18 }}>{e.annualMinWan != null ? `${e.annualMinWan}~${e.annualMaxWan}万` : (cleanSalaryText(job.salary) || '-')}</div>
          <div className="jhub-muted">月均年薪摊销 {e.monthlyAvgK != null ? `${e.monthlyAvgK}k` : '-'}</div>
        </div>
        <div className="jhub-metric">
          <div className="jhub-metricLabel">城市消费指数与结余参考</div>
          <div className="jhub-metricVal" style={{ fontSize: 18 }}>结余 {e.surplusK != null ? `${e.surplusK}k` : '-'} /月</div>
          <div className="jhub-muted">{e.matchedCity} · 指数 {e.costIndex} · 月成本约 {e.monthlyCostYuan}元</div>
        </div>
      </div>

      <div className="jhub-card">
        <AnnualBar job={job} />
        <div style={{ marginTop: 14 }}><strong>多维排名拆解</strong> <span className="jhub-muted">（权重可在「监控设置 → 排名权重」调整）</span></div>
        {[['tech', '技术匹配', '#a78bfa'], ['salary', '薪资水平', '#60a5fa'], ['city', '城市性价比', '#34d399'], ['hc', 'HC 信号', '#f59e0b'], ['deadline', '截止时效', '#f87171']].map(([k, label, color]) => (
          <div key={k} className="jhub-barRow">
            <div className="jhub-barLabel"><span>{label}（权重 {Math.round(((r.weights || {})[k] || 0) * 100)}%）</span><span>{r.breakdown[k] ?? 0}</span></div>
            <div className="jhub-barTrack" style={{ height: 10 }}><div className="jhub-barFill" style={{ width: `${r.breakdown[k] || 0}%`, background: color }} /></div>
          </div>
        ))}
        <div className="jhub-muted" style={{ marginTop: 6 }}>城市参考：{e.tier} · 一居月租参考 {e.rentYuan} 元 + 日常开销 {e.livingYuan} 元 = 月固定成本 {e.monthlyCostYuan} 元；结余率 {e.surplusRatio !== null ? `${Math.round(e.surplusRatio * 100)}%` : '-'}。属可编辑估算参考，非官方统计。</div>
      </div>

      {job.skillMatch && (
        <div className="jhub-card">
          <div className="jhub-row" style={{ marginBottom: 8 }}>
            <strong>技能熟练度匹配矩阵</strong>
            <span className="jhub-badge jhub-badge-brand">熟练度加权 {job.skillMatch.proficiencyRate !== null ? `${job.skillMatch.proficiencyRate}%` : '-'}</span>
            <span className="jhub-muted">达标 {job.skillMatch.hitCount} · 差一档 {job.skillMatch.partialCount} · 偏低 {job.skillMatch.lowCount} · 未掌握 {job.skillMatch.missingCount}</span>
          </div>
          <div className="jhub-muted" style={{ marginBottom: 6 }}>按 JD 要求等级（精通 4 / 熟练 3 / 熟悉 2 / 了解 1，标题核心技能额外加权）与你的简历技能熟练度加权计算，已联动上方技术匹配分。</div>
          <div className="jhub-scroll">
            <table className="jhub-table">
              <thead><tr><th>技能</th><th>JD 要求</th><th>我的熟练度</th><th>匹配状态</th><th>核心项</th></tr></thead>
              <tbody>
                {job.skillMatch.items.length === 0 && <tr><td colSpan={5} className="jhub-muted">JD 未识别出明确技能条目</td></tr>}
                {job.skillMatch.items.map(it => (
                  <tr key={it.name}>
                    <td><strong>{it.name}</strong></td>
                    <td><span className="jhub-badge">{it.jdLevelLabel}</span>{!it.jdExplicit && <span className="jhub-muted" style={{ marginLeft: 4 }}>默认</span>}</td>
                    <td>{it.hasSkill ? it.selfLevelLabel : <span className="jhub-muted">未具备</span>}</td>
                    <td>{it.state === 'hit' ? <span className="jhub-ok">✓ 达标</span> : it.state === 'partial' ? <span className="jhub-warn">↗ 差一档</span> : it.state === 'low' ? <span className="jhub-warn">⚠ 等级偏低</span> : <span className="jhub-err">✗ 未掌握</span>}</td>
                    <td>{it.inTitle ? <span className="jhub-badge jhub-badge-brand">标题核心</span> : <span className="jhub-muted">-</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="jhub-card">
        <div className="jhub-row" style={{ marginBottom: 8 }}>
          <strong>技术条目筛选与命中矩阵</strong>
          <span className="jhub-muted">JD 要求 vs 简历技能 + 筛选关键词</span>
          <span className="jhub-spacer" />
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('计算语义匹配（Ollama）', () =>
            apiFetch('/embed/score', { method: 'POST', body: { jobIds: [job.id] } }).then(res => `本地嵌入完成：模型 ${res.model}，已更新 ${res.updated} 条`))}>计算语义匹配</button>
        </div>
        {data.semanticInfo && <div className="jhub-muted" style={{ marginBottom: 6 }}>最近嵌入模型 {data.semanticInfo.model} · {fmtTime(data.semanticInfo.scoredAt)} 更新 {data.semanticInfo.count} 条</div>}
        <div className="jhub-scroll">
          <table className="jhub-table">
            <thead><tr><th>条目</th><th>JD 要求</th><th>我的画像</th><th>状态</th><th></th></tr></thead>
            <tbody>
              {cl.items.length === 0 && <tr><td colSpan={5} className="jhub-muted">未识别到技术条目，可在「简历中心」补充技能标签</td></tr>}
              {cl.items.map(it => (
                <tr key={it.name}>
                  <td><strong>{it.name}</strong></td>
                  <td>{it.inJd ? '需要' : '未提及'}</td>
                  <td>{it.hasSkill ? '已具备' : '未标记'}</td>
                  <td>{it.state === 'hit' ? <span className="jhub-ok">✓ 命中</span> : it.state === 'missing' ? <span className="jhub-warn">⚠ 待补齐/核对</span> : <span className="jhub-muted">加分项</span>}</td>
                  <td>{!it.hasSkill && <button className="jhub-btn" disabled={!!busy} onClick={() => onSaveSkills([...(data.resumeProfile?.skills || []), it.name])}>确会，标为已掌握</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="jhub-card">
        <div className="jhub-row">
          <strong>个人备注（登记进度、内推人、面试时间等）</strong>
          {note !== (job.note || '') && <span className="jhub-badge jhub-badge-warn">未保存</span>}
        </div>
        <textarea className="jhub-ta" style={{ marginTop: 6 }} value={note} onChange={e2 => setNote(e2.target.value)} placeholder="如：已内推，一面时间…" />
        <button className={`jhub-btn ${note !== (job.note || '') ? 'jhub-btn-primary' : ''}`} style={{ marginTop: 6 }} disabled={!!busy || note === (job.note || '')} onClick={() => runAction('保存备注', () => apiFetch('/jobs/note', { method: 'POST', body: { jobId: job.id, note } }))}>保存备注</button>
      </div>

      <div className="jhub-card">
        <strong>岗位详情与 JD 全文</strong>
        <div className="jhub-muted" style={{ marginTop: 4 }}>工作经验：{job.workYear || '未标注'} · 学历要求：{job.degree || '未标注'}</div>
        <div className="jhub-muted" style={{ marginTop: 4 }}>发布时间：{job.publishTime || '平台未提供'} · HR 活跃/回复：{job.hrActive || '未标注'}</div>
        <div className="jhub-row" style={{ marginTop: 8 }}>
          {job.url ? (
            <button className="jhub-btn jhub-btn-primary" disabled={Boolean(enriching)} onClick={() => onEnrichDetail([job.id])}>{enriching ? '详情补全中（面板可继续浏览）…' : '补全详情页完整 JD 与经验学历'}</button>
          ) : <span className="jhub-muted">该岗位无详情页 URL（早期无链接记录），无法自动补全</span>}
          {job.url && (job.jdText || '').length < 200 && <span className="jhub-muted">当前 JD 较短，建议点此补全</span>}
        </div>
        {job.hc !== null && job.hc !== undefined && <div className="jhub-muted" style={{ marginTop: 4 }}>当前招人数量（HC）：{job.hc} 人 · {job.deadline ? <>截止日期 {job.deadline}（<DeadlineText days={job.rank?.daysLeft} deadline={job.deadline} />）</> : ''}</div>}
        <div className="jhub-pre">{job.jdText || '（暂无文本 JD；通过粘贴原文导入可获得完整 JD 与结构化字段）'}</div>
      </div>
    </>
  )
}

function ResumeTab({ job, data, runAction, busy }) {
  const [platformKey, setPlatformKey] = useState(job.platform === '51job' ? 'job51' : job.platform === 'zhilian' ? 'zhilian' : job.platform === 'liepin' ? 'liepin' : 'boss')
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [polish, setPolish] = useState(null)
  const [useTemplate, setUseTemplate] = useState(false)
  const r = data.resumeProfile || {}

  return (
    <>
      <div className="jhub-card">
        <div className="jhub-row">
          <strong>简历针对性优化（本地 Ollama 模型，不出本机）</strong>
          <span className="jhub-spacer" />
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('AI 针对岗位优化简历中', () =>
            apiFetch('/ai/polish-resume', { method: 'POST', body: { jobId: job.id, mode: 'job' } }, { timeoutMs: 120000 }).then(res => {
              setPolish(res)
              return `本地模型 ${res.model} 已生成优化建议`
            }))}>针对本岗位生成简历优化建议</button>
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('生成个人优势文案中', () =>
            apiFetch('/ai/polish-resume', { method: 'POST', body: { jobId: job.id, mode: 'summary' } }, { timeoutMs: 120000 }).then(res => {
              setPolish(res)
              return '个人优势文案已生成'
            }))}>生成在线简历「个人优势」文案</button>
        </div>
        {polish && <div className="jhub-subcard"><div className="jhub-muted">模型 {polish.model}（生成内容请核对真实性，未掌握的技能不要照搬）</div><div className="jhub-pre">{polish.text}</div></div>}
        <div className="jhub-muted" style={{ marginTop: 6 }}>当前简历技能 {(r.skills || []).length} 项；修改完整简历信息请前往顶部「简历中心」。</div>
      </div>

      <div className="jhub-card">
        <div className="jhub-row">
          <strong>在线简历同步（停在「保存/公开」之前）</strong>
          <span className="jhub-spacer" />
          <label className="jhub-check" title="勾选后使用简历中心对应平台的模板草稿字段"><input type="checkbox" checked={useTemplate} onChange={e => { setUseTemplate(e.target.checked); setPreview(null) }} />用平台模板字段</label>
          <select className="jhub-select" value={platformKey} onChange={e => { setPlatformKey(e.target.value); setResult(null) }}>
            {PLATFORMS_SYNC.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </div>
        <div className="jhub-muted" style={{ marginTop: 6 }}>{data.executor?.dryRun ? '当前为 DRY_RUN：下方操作只做本地预演预览，不触碰浏览器。' : '当前为 LIVE：填入动作作用于你浏览器当前激活的标签页，且会先校验该标签域名确属所选平台；绝不自动点保存。'}</div>
        <div className="jhub-row" style={{ marginTop: 10 }}>
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('生成同步预览', async () => {
            const p = await apiFetch('/resume/preview', { method: 'POST', body: { platformKey, useTemplate } })
            setPreview(p)
          })}>生成字段同步预览</button>
          <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('执行简历填入预演/同步', async () => {
            const res = await apiFetch('/resume/sync-fill', { method: 'POST', body: { platformKey, useTemplate } }, { timeoutMs: 90000 })
            setResult(res)
            return res.message || '完成'
          }, { timeoutMs: 100000 })}>{data.executor?.dryRun ? 'DRY_RUN 同步预演' : '填入当前激活的简历页标签（停在保存前）'}</button>
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('打开平台页面', () => apiFetch('/browser/open-resume', { method: 'POST', body: { platformKey } }, { timeoutMs: 30000 }))}>在浏览器打开该平台</button>
        </div>

        {preview && (
          <div className="jhub-scroll" style={{ marginTop: 10 }}>
            <table className="jhub-table">
              <thead><tr><th>同步字段</th><th>将填入的内容</th><th>操作</th></tr></thead>
              <tbody>
                {preview.fields.map(f => (
                  <tr key={f.field}>
                    <td><strong>{f.label}</strong><div className="jhub-muted">{f.charCount} 字</div></td>
                    <td style={{ maxWidth: 360, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{f.value || <span className="jhub-warn">（空，请先在简历中心填写）</span>}</td>
                    <td><button className="jhub-btn" onClick={() => { navigator.clipboard?.writeText(f.value || '') }}>复制</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="jhub-muted" style={{ marginTop: 6 }}>{preview.note}</div>
          </div>
        )}
        {result && (
          <div className="jhub-subcard" style={{ marginTop: 10 }}>
            <div className="jhub-muted">{result.message}</div>
            {result.fields?.map(f => (
              <div key={f.field} className="jhub-row" style={{ marginTop: 6 }}>
                <span className={`jhub-badge ${f.status === 'filled' ? 'jhub-ok' : f.status === 'simulated' ? 'jhub-badge-brand' : 'jhub-warn'}`}>{f.status === 'filled' ? '已填入' : f.status === 'simulated' ? '模拟填入' : '未自动填入'}</span>
                <span>{f.field}</span>
                {f.reason && <span className="jhub-muted">{f.reason}</span>}
                <button className="jhub-btn" onClick={() => navigator.clipboard?.writeText(f.value)}>复制内容</button>
              </div>
            ))}
            {result.screenshotFile && <img className="jhub-img" src={`/api/dsh-job-hub/screenshot?file=${encodeURIComponent(result.screenshotFile)}`} alt="填入后页面截图" />}
          </div>
        )}
      </div>
    </>
  )
}

function ChatTab({ job, data, runAction, busy, openInboxView, openInboxThread }) {
  const [message, setMessage] = useState(() => defaultGreeting(job, data.resumeProfile))
  const [prepared, setPrepared] = useState(null)
  const [reply, setReply] = useState('')
  const [dir, setDir] = useState('in')
  const interactions = (data.interactions || []).filter(i => i.jobId === job.id)
  const attach = data.attachmentInfo || {}

  const doPrepare = () => runAction('预填沟通话术中', async () => {
    const r = await apiFetch('/chat/prepare', { method: 'POST', body: { jobId: job.id, message } }, { timeoutMs: 120000 })
    setPrepared({ ...r, interactionId: r.interactionId })
    return r.simulated ? 'DRY_RUN 模拟完成：未打开浏览器；可在历史中查看模拟记录。' : '已在浏览器填入话术并停在发送前，请核对后亲自点击发送或附件。'
  }, { timeoutMs: 130000 })

  return (
    <>
      <div className="jhub-card">
        <div className="jhub-row" style={{ marginBottom: 8 }}>
          <strong>在线交流 · 话术起草与半自动填入</strong>
          <span className="jhub-spacer" />
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('AI 润色话术', async () => {
            const r = await apiFetch('/ai/polish-message', { method: 'POST', body: { jobId: job.id, draft: message } }, { timeoutMs: 90000 })
            setMessage(r.text)
            return '本地模型已润色话术（请确认措辞符合事实）'
          }, { timeoutMs: 100000 })}>本地 AI 润色话术</button>
        </div>
        <textarea className="jhub-ta" value={message} onChange={e => setMessage(e.target.value)} />
        <div className="jhub-row" style={{ marginTop: 8 }}>
          <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={doPrepare}>{data.executor?.dryRun ? 'DRY_RUN 预演填入（不碰浏览器）' : '填入沟通框（停在发送前）'}</button>
          {!job.url && <span className="jhub-muted">该岗位无 URL，可在浏览器手动打开会话</span>}
        </div>
        {prepared && (
          <div className="jhub-subcard" style={{ marginTop: 10 }}>
            <div className="jhub-muted">{prepared.simulated ? '模拟步骤：' + (prepared.steps || []).join(' → ') : `已停在发送前（heldBeforeSend） · 话术填入：${prepared.greetingFilled ? '成功' : '未找到输入框，请手动粘贴下方草稿'}`}</div>
            {!prepared.simulated && !prepared.greetingFilled && <button className="jhub-btn" style={{ marginTop: 6 }} onClick={() => navigator.clipboard?.writeText(message)}>复制话术草稿</button>}
            {prepared.screenshotPath && <img className="jhub-img" src={`/api/dsh-job-hub/screenshot?file=${encodeURIComponent(String(prepared.screenshotPath).split(/[\\/]/).pop())}`} alt="沟通页截图" />}
            {prepared.interactionId && !prepared.simulated && (
              <button className="jhub-btn" style={{ marginTop: 6 }} disabled={!!busy} onClick={() => runAction('登记已发送', () =>
                apiFetch('/interactions/status', { method: 'POST', body: { id: prepared.interactionId, status: 'done' } }))}>我已在浏览器点发送，标记完成</button>
            )}
          </div>
        )}
      </div>

      <div className="jhub-card">
        <strong>附件简历发送（浏览器安全半自动模式）</strong>
        <div className="jhub-row" style={{ marginTop: 8 }}>
          <span className={`jhub-badge ${attach.ok ? 'jhub-ok' : 'jhub-warn'}`}>{attach.ok ? `已就绪 · ${attach.fileName} (${Math.round(attach.sizeBytes / 1024)}KB)` : '附件未就绪'}</span>
          <span className="jhub-muted">{attach.ok ? attach.filePath : attach.error}</span>
        </div>
        <div className="jhub-muted" style={{ marginTop: 6 }}>说明：浏览器安全机制禁止脚本直接给文件上传框赋值（WebBridge 亦无 upload 接口），因此我们提供「打开附件所在文件夹 + 预填话术停住 → 你把文件拖进聊天窗并亲自点发送 → 回来一键登记」的安全闭环。</div>
        <div className="jhub-row" style={{ marginTop: 8 }}>
          <button className="jhub-btn" disabled={!attach.ok || !!busy} onClick={() => runAction('打开附件所在文件夹', () =>
            apiFetch('/attachments/open-folder', { method: 'POST', body: { filePath: attach.filePath } }))}>打开附件所在文件夹（供拖入）</button>
          <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('保存附件路径后登记发送', async () => {
            await apiFetch('/interactions', { method: 'POST', body: { jobId: job.id, kind: 'attachment', direction: 'out', content: message, fileName: attach.fileName || '简历附件', status: 'done' } })
          })}>已手动发送附件，登记到时间线</button>
          {!attach.ok && <span className="jhub-muted">请到「简历中心」填写简历 PDF/DOC/DOCX 本地路径</span>}
        </div>
      </div>

      <div className="jhub-card">
        <strong>登记沟通记录 / HR 回复 / 跟进笔记</strong>
        <div className="jhub-row" style={{ marginTop: 6 }}>
          <select className="jhub-select" value={dir} onChange={e => setDir(e.target.value)}>
            <option value="in">HR 回复 / 来电</option>
            <option value="note">个人跟进笔记</option>
            <option value="out">已人工外发消息</option>
          </select>
        </div>
        <textarea className="jhub-ta" style={{ marginTop: 6 }} value={reply} onChange={e => setReply(e.target.value)} placeholder="粘贴 HR 回复原文或记录下次跟进时间…" />
        <button className="jhub-btn" style={{ marginTop: 6 }} disabled={!!busy || !reply.trim()} onClick={() => runAction('登记沟通记录', async () => {
          await apiFetch('/interactions', { method: 'POST', body: { jobId: job.id, kind: dir === 'note' ? 'note' : 'message', direction: dir, content: reply, status: 'done' } })
          setReply('')
          return '已写入沟通时间线'
        })}>写入时间线</button>

        {interactions.map(it => (
          <div key={it.id} className="jhub-subcard">
            <div className="jhub-row">
              <span className="jhub-badge">{it.direction === 'in' ? 'HR/对方' : it.direction === 'note' ? '笔记' : '我发出'}</span>
              <span className="jhub-muted">{it.kind} · {taskStatusLabel(it.status === 'done' ? 'succeeded' : it.status === 'simulated' ? 'simulated' : it.status)}</span>
              <span className="jhub-muted">{fmtTime(it.createTime)}</span>
              {it.fileName && <span className="jhub-badge">附件：{it.fileName}</span>}
              {it.status === 'prepared' && <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('标记已发送', () => apiFetch('/interactions/status', { method: 'POST', body: { id: it.id, status: 'done' } }))}>标记已发送</button>}
            </div>
            <div className="jhub-pre">{it.content}</div>
          </div>
        ))}
      </div>

      <div className="jhub-card">
        <div className="jhub-row">
          <strong>关联的聚合私信会话</strong>
          <span className="jhub-muted">（来自「私信聚合」按岗位/公司匹配）</span>
          <span className="jhub-spacer" />
          {openInboxView && <button className="jhub-btn" onClick={() => openInboxView('')}>打开私信聚合 →</button>}
        </div>
        {(() => {
          const shortComp = String(job.company || '').slice(0, 6)
          const related = (data.inboxThreads || []).filter(t =>
            t.jobId === job.id || (!t.jobId && shortComp.length >= 3 && String(t.company || '').includes(shortComp))
          ).slice(0, 6)
          if (!related.length) return <div className="jhub-muted" style={{ marginTop: 6 }}>暂无关联的同步会话；可在「私信聚合」执行 CUA 同步或手动录入 HR 回复。</div>
          return related.map(t => (
            <div key={t.id} className="jhub-subcard jhub-row" style={{ cursor: openInboxThread ? 'pointer' : 'default' }} onClick={() => openInboxThread?.(t.id)}>
              <span className="jhub-badge">{platformLabel(t.platform)}</span>
              <strong>{t.contactName || t.company || '会话'}</strong>
              <span className="jhub-muted" style={{ flex: 1, minWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.lastMessage}</span>
              {t.unreadCount > 0 && <span className="jhub-badge jhub-badge-err">{t.unreadCount} 未读</span>}
              {openInboxThread && <span className="jhub-link">打开 →</span>}
            </div>
          ))
        })()}
      </div>
    </>
  )
}

export function JobDetail({ job, data, runAction, busy, onSaveSkills, listHidden, onShowList, onMobileBack, openInboxView, openInboxThread, onEnrichDetail, enriching, navInfo }) {
  const [tab, setTab] = useState('overview')
  const cleanedSalary = jobSalaryText(job)
  return (
    <div className="jhub-detail">
      <div className="jhub-detailHead">
        <div className="jhub-row" style={{ flexWrap: 'nowrap' }}>
          <button type="button" className="jhub-btn jhub-iconbtn jhub-mobileOnly" title="返回列表" onClick={onMobileBack}><Icon name="back" size={16} /></button>
          {listHidden && <button type="button" className="jhub-btn" title="展开左侧岗位列表" onClick={onShowList}><Icon name="panelLeft" size={14} />列表</button>}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="jhub-titleRow">
              {job.url
                ? <a className="jhub-jobTitle" href={job.url} target="_blank" rel="noopener noreferrer">{job.title} ↗</a>
                : <span className="jhub-jobTitle">{job.title}</span>}
            <span className="jhub-badge">{platformLabel(job.platform)}</span>
            {job.status === 'archived' && <span className="jhub-badge">已归档</span>}
            {job.trackStatus && <span className="jhub-badge jhub-ok">{TRACK_LABEL[job.trackStatus] || job.trackStatus}</span>}
            </div>
            <div className="jhub-muted jhub-ellipsis" style={{ marginTop: 3 }} title={`${job.company || ''} · ${job.city || ''}`}>
              {job.company || '未识别公司'} · {job.city || '-'} · <span className="jhub-salary">{cleanedSalary || '薪资面议'}</span>
            </div>
          </div>
        </div>
        <div className="jhub-row" style={{ marginTop: 10, gap: 6 }}>
          <span className="jhub-muted">登记阶段</span>
          <select className="jhub-select" value={job.trackStatus || ''} disabled={!!busy} onChange={e => runAction('更新登记阶段', () =>
            apiFetch('/jobs/track', { method: 'POST', body: { jobId: job.id, trackStatus: e.target.value } }))}>
            {(data.trackStatuses || []).map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {job.url && <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('在浏览器打开岗位', () => apiFetch('/browser/open', { method: 'POST', body: { url: job.url } }).then(() => '已在默认浏览器打开岗位链接'))}>在浏览器打开<Icon name="external" size={12} /></button>}
          <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('加入审批队列', async () => {
            const r = await apiFetch('/tasks', { method: 'POST', body: { jobId: job.id } })
            return r.created ? '已生成待确认话术任务，请到顶部「审批」视图批准执行' : '该岗位已有进行中的任务，已在审批队列中'
          })}>加入审批队列</button>
          <span className="jhub-spacer" />
          <button type="button" className="jhub-btn jhub-iconbtn" data-active={job.favorite} title={job.favorite ? '取消收藏' : '收藏'} disabled={!!busy}
            onClick={() => runAction('切换收藏', () => apiFetch('/jobs/favorite', { method: 'POST', body: { jobId: job.id, favorite: !job.favorite } }))}>
            <Icon name={job.favorite ? 'starFill' : 'star'} size={15} />
          </button>
          {navInfo && navInfo.index >= 0 && (
            <>
              <span className="jhub-muted" style={{ fontSize: 11.5, minWidth: 38, textAlign: 'right' }} title="当前在筛选结果中的位置">{navInfo.index + 1}/{navInfo.total}</span>
              <button type="button" className="jhub-btn jhub-iconbtn" title="上一个岗位（↑）" disabled={navInfo.index <= 0} onClick={navInfo.onPrev}><Icon name="chevronUp" size={15} /></button>
              <button type="button" className="jhub-btn jhub-iconbtn" title="下一个岗位（↓）" disabled={navInfo.index >= navInfo.total - 1} onClick={navInfo.onNext}><Icon name="chevronDown" size={15} /></button>
            </>
          )}
        </div>
        <div className="jhub-tabs" style={{ marginTop: 8 }}>
          <button className="jhub-tab" data-active={tab === 'overview'} onClick={() => setTab('overview')}>概览与匹配</button>
          <button className="jhub-tab" data-active={tab === 'resume'} onClick={() => setTab('resume')}>简历同步与完善</button>
          <button className="jhub-tab" data-active={tab === 'chat'} onClick={() => setTab('chat')}>在线交流与附件</button>
        </div>
      </div>
      <div className="jhub-detailBody">
        <div className="jhub-detailInner">
        {tab === 'overview' && <OverviewTab job={job} data={data} runAction={runAction} busy={busy} onSaveSkills={onSaveSkills} onEnrichDetail={onEnrichDetail} enriching={enriching} />}
        {tab === 'resume' && <ResumeTab job={job} data={data} runAction={runAction} busy={busy} />}
        {tab === 'chat' && <ChatTab key={`chat-${job.id}`} job={job} data={data} runAction={runAction} busy={busy} openInboxView={openInboxView} openInboxThread={openInboxThread} />}
        </div>
      </div>
    </div>
  )
}
