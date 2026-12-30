import React, { useEffect, useMemo, useState } from 'react'
import { apiFetch, TRACK_LABEL, PLATFORMS_SYNC, copyText } from '../api.js'
import { Icon } from '../icons.jsx'
import { Badge } from './common.jsx'

function fmtTimeText(ms) {
  try { return new Date(Number(ms)).toLocaleString() } catch { return '' }
}
function platformLabelText(p) {
  return ({ boss: 'Boss直聘', job51: '前程无忧 51job', zhilian: '智联招聘', liepin: '猎聘' })[p] || p
}

function cloneTemplate(t) {
  if (!t) return { platform: 'boss', variant: 'agent', fields: {}, projects: [] }
  return JSON.parse(JSON.stringify(t))
}

function projectToSlot(p, meta) {
  const fit = (s, max) => {
    const str = String(s || '').trim()
    return str.length <= max ? str : str.slice(0, max).replace(/[^\n。]*$/, '') || str.slice(0, max)
  }
  return {
    name: p.name || '',
    role: p.role || '',
    period: p.period || '',
    link: p.link || '',
    description: fit(p.description || (p.bullets || []).join('\n'), meta.projectDescMax),
    achievement: fit((p.achievements || []).slice(0, 1).join('\n'), meta.projectAchievementMax),
  }
}

function CharBadge({ len, max }) {
  return <span className={`jhub-badge ${len > max ? 'jhub-badge-err' : ''}`}>{len} / {max} 字</span>
}

export function ResumeCenter({ data, runAction, busy, setSelectedId, openWorkspace, initialPlatform, onConsumeInitialPlatform, openRepoFile }) {
  const r = data.resumeProfile || {}
  const rFingerprint = JSON.stringify(r)
  const [subTab, setSubTab] = useState('profile')
  const [form, setForm] = useState({
    skillsText: (r.skills || []).join(', '),
    advantages: r.advantages || '',
    summary: r.summary || '',
    expectRole: r.expectRole || '',
    expectCities: r.expectCities || '',
    experiencesText: r.experiencesText || '',
    attachmentPath: r.attachmentPath || '',
  })
  const [polishOut, setPolishOut] = useState('')
  const [syncPlatform, setSyncPlatform] = useState('boss')
  const [syncSource, setSyncSource] = useState('profile')
  const [preview, setPreview] = useState(null)

  // Platform template editor state
  const [platform, setPlatform] = useState(initialPlatform || 'boss')
  const metaList = data.templateMetas || []
  const serverTpl = data.platformTemplates?.[platform]
  const serverKey = `${platform}:${serverTpl?.updatedAt || 0}`
  const [tplForm, setTplForm] = useState(() => cloneTemplate(serverTpl || data.platformTemplates?.boss))
  const [tplDirty, setTplDirty] = useState(false)
  const [buildVariant, setBuildVariant] = useState(r.variant || 'agent')
  const [lastExport, setLastExport] = useState(null)
  const [variantsData, setVariantsData] = useState(null)
  const [tplSyncPreview, setTplSyncPreview] = useState(null)
  const [fillFieldKey, setFillFieldKey] = useState('advantages')

  useEffect(() => {
    setForm({
      skillsText: (r.skills || []).join(', '),
      advantages: r.advantages || '',
      summary: r.summary || '',
      expectRole: r.expectRole || '',
      expectCities: r.expectCities || '',
      experiencesText: r.experiencesText || '',
      attachmentPath: r.attachmentPath || '',
    })
    // Only reset when persisted values actually change (not on 8s poll object identity).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rFingerprint])

  useEffect(() => {
    const next = data.platformTemplates?.[platform]
    if (next) setTplForm(cloneTemplate(next))
    if (next?.variant) setBuildVariant(next.variant)
    setTplDirty(false)
    setLastExport(null)
    setTplSyncPreview(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey])

  useEffect(() => {
    if (initialPlatform) {
      if (tplDirty && initialPlatform !== platform && !window.confirm('当前平台模板有未保存修改，载入新模板将丢弃这些修改，继续？')) {
        onConsumeInitialPlatform?.()
        return
      }
      setPlatform(initialPlatform)
      setSubTab('templates')
      onConsumeInitialPlatform?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPlatform, onConsumeInitialPlatform])

  useEffect(() => {
    let alive = true
    if (subTab !== 'templates' || variantsData) return
    apiFetch('/repo/variants').then(v => { if (alive) setVariantsData(v) }).catch(() => {})
    return () => { alive = false }
  }, [subTab, variantsData])

  const meta = useMemo(() => metaList.find(m => m.key === platform) || metaList[0] || { key: platform, fields: [], projectDescMax: 3000, projectAchievementMax: 1000 }, [metaList, platform])
  const attach = data.attachmentInfo || {}
  const favJobs = (data.jobs || []).filter(j => j.favorite)
  const variantsItems = data.resumeVariants?.items || []

  const buildPayload = () => ({
    skills: form.skillsText.split(/[,，、\n]/).map(s => s.trim()).filter(Boolean),
    advantages: form.advantages,
    summary: form.summary,
    expectRole: form.expectRole,
    expectCities: form.expectCities,
    experiencesText: form.experiencesText,
    attachmentPath: form.attachmentPath,
    skillsDetail: r.skillsDetail || '',
    variant: r.variant || '',
    sourceTitle: r.sourceTitle || '',
    sourceUpdated: r.sourceUpdated || '',
  })

  const saveProfile = () => runAction('保存简历画像', () => apiFetch('/resume/profile', { method: 'POST', body: { resumeProfile: buildPayload() } }).then(() => '简历画像已保存；岗位技术命中与排名已联动更新'))

  const importVariant = (key) => runAction('从定稿仓同步简历', () => apiFetch('/resume/import-repo', { method: 'POST', body: { variant: key } }).then(res => {
    setBuildVariant(key)
    return `已同步「${res.title}」：技能 ${res.resumeProfile.skills.length} 项、项目经历与优势已更新${res.pdfInfo?.ok ? '，PDF 附件已绑定' : ''}；平台模板如需换用此底稿请到「各平台简历模板」点「按所选底稿重新生成」`
  }))

  const setField = (key, value) => { setTplForm(f => ({ ...f, fields: { ...(f.fields || {}), [key]: value } })); setTplDirty(true) }
  const setProjectField = (idx, key, value) => {
    setTplForm(f => ({ ...f, projects: (f.projects || []).map((p, i) => i === idx ? { ...p, [key]: value } : p) }))
    setTplDirty(true)
  }

  const saveTemplate = (exportMarkdown) => runAction(exportMarkdown ? '保存并导出模板' : '保存平台模板', async () => {
    const res = await apiFetch('/templates/save', { method: 'POST', body: { platformKey: platform, template: tplForm, exportMarkdown } })
    setTplDirty(false)
    setTplForm(cloneTemplate(res.template))
    if (res.exportedPath) setLastExport({ platform, path: res.exportedPath })
    const warn = res.validation && !res.validation.ok ? `；注意有 ${res.validation.issues.length} 项超出参考字数上限` : ''
    return { notice: (exportMarkdown ? `已保存并导出到简历仓 ${res.exportedPath}` : '平台模板已保存到插件库') + warn, tone: res.validation && !res.validation.ok ? 'warn' : 'ok' }
  })

  const switchPlatform = (key) => {
    if (key === platform) return
    if (tplDirty && !window.confirm('当前平台模板有未保存修改，切换平台将丢弃这些修改，继续？')) return
    setPlatform(key)
  }
  const projectReplacements = (variantsData?.variants?.[buildVariant || tplForm.variant] || variantsData?.variants?.agent || variantsData?.variants?.java || {}).projects || []

  return (
    <div className="jhub-body">
      <div className="jhub-pageInner">
        <div className="jhub-cardHead">
          <div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>简历与平台模板中心</div>
            <div className="jhub-muted">与 <span className="jhub-mono">juice094/resume</span> 定稿真源联动 · 当前岗位匹配技能 {r.skills?.length || 0} 项</div>
          </div>
          <span className="jhub-spacer" />
          <button type="button" className="jhub-btn" onClick={() => openRepoFile?.('')}><Icon name="repo" size={14} />打开简历仓库</button>
        </div>

        <div className="jhub-subnav">
          <button type="button" className="jhub-tab" data-active={subTab === 'profile'} onClick={() => setSubTab('profile')}>简历画像与在线同步</button>
          <button type="button" className="jhub-tab" data-active={subTab === 'templates'} onClick={() => setSubTab('templates')}>
            各平台简历模板 <span className="jhub-navCount">4</span>
          </button>
        </div>

        {subTab === 'profile' && (
          <>
            <div className="jhub-grid2" style={{ marginBottom: 14 }}>
              {variantsItems.map(v => {
                const active = r.variant === v.key
                return (
                  <div key={v.key} className="jhub-card" style={{ marginBottom: 0, borderColor: active ? 'var(--dsw-alias-border-selected)' : undefined }}>
                    <div className="jhub-row" style={{ justifyContent: 'space-between' }}>
                      <strong>{v.key === 'java' ? 'Java 保底版' : 'Agent 主投版'}</strong>
                      {active ? <Badge tone="ok">当前求职画像来源</Badge> : <Badge>{v.updated || '定稿'}</Badge>}
                    </div>
                    <div style={{ marginTop: 6, fontWeight: 500 }}>{v.title}</div>
                    <div className="jhub-muted" style={{ marginTop: 4 }}>{v.expectRole} · 技能标签 {v.skillCount} · 项目 {v.projectCount} · {v.pdfExists ? 'PDF 已导出' : 'PDF 未找到'}</div>
                    <div className="jhub-mono jhub-tertiary" style={{ marginTop: 4 }}>{v.relPath} · 更新 {v.updated || '-'}</div>
                    <div className="jhub-row" style={{ marginTop: 10 }}>
                      <button type="button" className={`jhub-btn ${active ? '' : 'jhub-btn-primary'}`} disabled={!!busy || !data.resumeVariants?.available} onClick={() => importVariant(v.key)}>
                        {active ? '重新同步此版本' : `设为当前画像（${v.key === 'java' ? 'Java' : 'Agent'}）`}
                      </button>
                      <button type="button" className="jhub-btn" onClick={() => openRepoFile?.(v.relPath)}>查看 Markdown 定稿</button>
                      {v.pdfExists && <button type="button" className="jhub-btn jhub-btn-ghost" onClick={() => openRepoFile?.(v.pdfRelPath)}>预览 PDF</button>}
                    </div>
                  </div>
                )
              })}
              {!variantsItems.length && (
                <div className="jhub-card" style={{ gridColumn: '1 / -1' }}>
                  <strong>未检测到简历定稿仓</strong>
                  <div className="jhub-muted" style={{ marginTop: 4 }}>请在主行 <span className="jhub-mono">config.resumeRepoRoot</span> 指向含 <span className="jhub-mono">handwritten/</span> 的简历定稿仓（默认 <span className="jhub-mono">~/dev/juice094/resume</span>）。下方仍可手动维护简历画像。</div>
                </div>
              )}
            </div>

            <div className="jhub-card">
              <div className="jhub-cardHead">
                <span className="jhub-cardTitle">当前匹配用简历画像</span>
                {r.sourceTitle && <span className="jhub-muted">来源：{r.sourceTitle}{r.sourceUpdated ? `（${r.sourceUpdated}）` : ''}</span>}
                <span className="jhub-spacer" />
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={saveProfile}>保存简历画像</button>
                <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('AI 生成个人优势文案', async () => {
                  await apiFetch('/resume/profile', { method: 'POST', body: { resumeProfile: buildPayload() } })
                  const res = await apiFetch('/ai/polish-resume', { method: 'POST', body: { mode: 'summary' } }, { timeoutMs: 120000 })
                  setPolishOut(res.text)
                  return '已生成本地 Ollama 个人优势草稿（请核对事实后采纳）'
                }, { timeoutMs: 130000 })}>AI 生成个人优势文案</button>
              </div>
              <div className="jhub-kv">
                <span className="jhub-muted">技能标签（用于匹配）</span>
                <input className="jhub-input" value={form.skillsText} onChange={e => setForm(f => ({ ...f, skillsText: e.target.value }))} placeholder="如 Java, Spring Boot, MySQL, Spring AI" />
                <span className="jhub-muted">个人优势 / 自我评价</span>
                <textarea className="jhub-ta" value={form.advantages} onChange={e => setForm(f => ({ ...f, advantages: e.target.value }))} />
                <span className="jhub-muted">一句话定位</span>
                <input className="jhub-input" value={form.summary} onChange={e => setForm(f => ({ ...f, summary: e.target.value }))} />
                <span className="jhub-muted">期望职位</span>
                <input className="jhub-input" value={form.expectRole} onChange={e => setForm(f => ({ ...f, expectRole: e.target.value }))} />
                <span className="jhub-muted">期望城市</span>
                <input className="jhub-input" value={form.expectCities} onChange={e => setForm(f => ({ ...f, expectCities: e.target.value }))} placeholder="如 北京, 上海, 杭州" />
                <span className="jhub-muted">项目与经历原文（AI 参考）</span>
                <textarea className="jhub-ta" rows={4} value={form.experiencesText} onChange={e => setForm(f => ({ ...f, experiencesText: e.target.value }))} />
                <span className="jhub-muted">简历附件本地路径</span>
                <input className="jhub-input" value={form.attachmentPath} onChange={e => setForm(f => ({ ...f, attachmentPath: e.target.value }))} />
              </div>
              {r.skillsDetail && (
                <details style={{ marginTop: 10 }}>
                  <summary className="jhub-muted" style={{ cursor: 'pointer' }}>查看定稿仓完整 12 条专业技能明细（平台模板默认使用全文）</summary>
                  <div className="jhub-pre jhub-subcard">{r.skillsDetail}</div>
                </details>
              )}
              {polishOut && (
                <div className="jhub-subcard">
                  <div className="jhub-muted">本地模型建议（未掌握的技能请勿照搬）：</div>
                  <div className="jhub-pre">{polishOut}</div>
                  <button type="button" className="jhub-btn" style={{ marginTop: 6 }} onClick={() => {
                    const firstBlock = polishOut.split(/\n\s*\n/).map(s => s.replace(/^#+\s*/, '')).find(s => s.length >= 40) || polishOut
                    setForm(f => ({ ...f, advantages: firstBlock.slice(0, 600) }))
                    setPolishOut('')
                  }}>采纳到个人优势编辑框（需点保存生效）</button>
                </div>
              )}
            </div>

            <div className="jhub-card">
              <div className="jhub-cardHead">
                <span className="jhub-cardTitle">在线简历同步与附件</span>
                <span className="jhub-spacer" />
                <Badge tone={attach.ok ? 'ok' : 'warn'}>{attach.ok ? `附件就绪 · ${Math.round(attach.sizeBytes / 1024)} KB` : '附件未就绪'}</Badge>
                <span className="jhub-muted">{attach.ok ? attach.fileName : attach.error}</span>
              </div>
              <div className="jhub-row" style={{ marginTop: 4 }}>
                <span className="jhub-muted">目标平台：</span>
                <select className="jhub-select" value={syncPlatform} onChange={e => { setSyncPlatform(e.target.value); setPreview(null) }}>
                  {PLATFORMS_SYNC.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
                <span className="jhub-muted">字段来源：</span>
                <select className="jhub-select" value={syncSource} onChange={e => { setSyncSource(e.target.value); setPreview(null) }}>
                  <option value="profile">当前简历画像（优势/期望/技能）</option>
                  <option value="template">对应平台的模板草稿（多字段）</option>
                </select>
                <span className="jhub-spacer" />
                {attach.ok && <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('打开附件文件夹', () => apiFetch('/attachments/open-folder', { method: 'POST', body: { filePath: attach.filePath } }))}>打开附件文件夹</button>}
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('预览同步字段', async () => {
                  const p = await apiFetch('/resume/preview', { method: 'POST', body: { platformKey: syncPlatform, useTemplate: syncSource === 'template' } })
                  setPreview(p)
                  return ''
                })}>预览同步字段</button>
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('打开平台页面', () => apiFetch('/browser/open-resume', { method: 'POST', body: { platformKey: syncPlatform } }))}>在浏览器打开平台</button>
                <span className="jhub-muted">CUA 字段：</span>
                <select className="jhub-select" value={fillFieldKey} onChange={e => setFillFieldKey(e.target.value)}>
                  <option value="advantages">个人优势</option>
                  <option value="skillsText">专业技能</option>
                </select>
                <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => { setPreview(null); runAction('简历同步预演/填入', async () => {
                  if (syncSource === 'profile') await apiFetch('/resume/profile', { method: 'POST', body: { resumeProfile: buildPayload() } })
                  const r = await apiFetch('/resume/sync-fill', { method: 'POST', body: { platformKey: syncPlatform, useTemplate: syncSource === 'template', fieldKey: fillFieldKey } }, { timeoutMs: 90000 })
                  if (r.cuaHandoff) setPreview({ fields: [], note: r.message, cuaPrompt: r.prompt })
                  else if (r.fields) setPreview({ fields: r.fields.map(f => ({ ...f, label: f.label || f.field, charCount: (f.value || '').length, maxChars: f.maxChars || 3000 })), note: r.message || '', screenshotUrl: r.screenshotFile ? `/api/dsh-job-hub/screenshot?file=${encodeURIComponent(r.screenshotFile)}` : '' })
                  return { notice: r.message || '简历同步已完成', tone: r.empty ? 'warn' : 'ok' }
                }, { timeoutMs: 100000 }) }}>先保存画像并{data.executor?.dryRun ? ' DRY_RUN 预演' : ' 执行 CUA 填入'}</button>
              </div>
              <div className="jhub-tertiary" style={{ marginTop: 8 }}>DRY_RUN 模式只做本地预演不碰浏览器；默认 LIVE 通道为 CUA（生成隔离窗口填入任务，执行后结果与截图自动回传到本页），绝不点击发送/公开。也可使用「各平台简历模板」Tab 的直接填入按钮。</div>
              {preview && (
                <div className="jhub-subcard" style={{ marginTop: 10 }}>
                  {preview.cuaPrompt && (
                    <div style={{ marginBottom: 10 }}>
                      <div className="jhub-row" style={{ marginBottom: 6 }}>
                        <span className="jhub-muted">已生成 CUA 任务（复制下方指令发给 DSH 会话即可执行）</span>
                        <button type="button" className="jhub-btn jhub-btn-primary" onClick={() => copyText(preview.cuaPrompt)}>复制 CUA 填入指令</button>
                      </div>
                      <pre className="jhub-codeBox">{preview.cuaPrompt}</pre>
                    </div>
                  )}
                  {(preview.fields || []).map(f => (
                    <div key={f.field} className="jhub-row" style={{ padding: '6px 0', borderBottom: '.5px solid var(--dsw-alias-border-l1)' }}>
                      <strong style={{ width: 150 }}>{f.label}</strong>
                      {f.status && <Badge tone={f.status === 'filled' ? 'ok' : f.status === 'simulated' ? 'brand' : 'warn'}>{f.status === 'filled' ? '已填入' : f.status === 'simulated' ? '模拟' : '未填入'}</Badge>}
                      <span style={{ flex: 1, minWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.value || <span className="jhub-warn">（空）</span>}</span>
                      {f.reason && <span className="jhub-tertiary">{f.reason}</span>}
                      <CharBadge len={f.charCount} max={f.maxChars || 3000} />
                      <button type="button" className="jhub-btn" onClick={() => copyText(f.value || '')}>复制</button>
                    </div>
                  ))}
                  {preview.screenshotUrl && <img className="jhub-img" src={preview.screenshotUrl} alt="同步结果截图" />}
                  <div className="jhub-muted" style={{ marginTop: 6 }}>{preview.note}</div>
                </div>
              )}
            </div>

            <div className="jhub-card">
              <div className="jhub-cardTitle">我的岗位收藏夹（{favJobs.length}）</div>
              <div className="jhub-grid4" style={{ marginTop: 8, marginBottom: 0 }}>
                {favJobs.map(j => (
                  <div key={j.id} className="jhub-subcard" style={{ marginTop: 0, cursor: 'pointer' }} onClick={() => { setSelectedId(j.id); openWorkspace() }}>
                    <strong>{j.title}</strong>
                    <div className="jhub-muted">{j.company || '-'} · {j.salary || '-'}</div>
                    <div className="jhub-muted">排名 {j.rank?.overall ?? 0} · {TRACK_LABEL[j.trackStatus] || '未登记'}</div>
                  </div>
                ))}
                {!favJobs.length && <div className="jhub-muted">还没有收藏岗位（在工作台岗位列表点星标收藏）</div>}
              </div>
            </div>
          </>
        )}

        {subTab === 'templates' && (
          <>
            <div className="jhub-subnav" style={{ marginBottom: 12 }}>
              {PLATFORMS_SYNC.map(p => (
                <button key={p.key} type="button" className="jhub-tab" data-active={platform === p.key} onClick={() => switchPlatform(p.key)}>
                  {p.label}
                  {data.platformTemplates?.[p.key]?.variant && <span className="jhub-tertiary">· {data.platformTemplates[p.key].variant === 'java' ? 'Java' : 'Agent'}</span>}
                </button>
              ))}
              <span className="jhub-spacer" />
            </div>

            <div className="jhub-card">
              <div className="jhub-row">
                <strong style={{ fontSize: 14 }}>{meta.label || platform} 逐栏简历模板</strong>
                {tplDirty ? <Badge tone="warn">有未保存修改</Badge> : <Badge tone="ok">已同步到本地库</Badge>}
                <span className="jhub-spacer" />
                <span className="jhub-muted">底稿版本：</span>
                <select className="jhub-select" value={buildVariant} onChange={e => setBuildVariant(e.target.value)}>
                  <option value="agent">Agent 主投版</option>
                  <option value="java">Java 保底版</option>
                </select>
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('按定稿生成模板草稿', async () => {
                  if (tplDirty && !window.confirm('重新生成会覆盖当前尚未保存的模板修改，继续？')) return undefined
                  const res = await apiFetch('/templates/build', { method: 'POST', body: { platformKey: platform, variant: buildVariant } })
                  setTplForm(cloneTemplate(res.template))
                  setBuildVariant(res.template.variant)
                  setTplDirty(true)
                  setLastExport(null)
                  return `已按${res.template.variant === 'java' ? ' Java 保底版' : ' Agent 主投版'}重新生成表单草稿（尚未保存，确认后请点「保存」或「导出到简历仓」）`
                })}>按所选底稿重新生成</button>
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => saveTemplate(false)}>保存模板</button>
                <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => saveTemplate(true)}><Icon name="download" size={13} />保存并导出到简历仓</button>
              </div>
              <div className="jhub-tertiary" style={{ marginTop: 8 }}>
                导出位置：<span className="jhub-mono">resume/agent/drafts/platform-{(meta.exportSlug || platform)}.md</span>（公开仓指定的候选草稿区，不触碰 <span className="jhub-mono">handwritten/</span> 定稿真源；插件不执行 git commit/push）。线上保存前请核对期望薪资、城市与岗位名。
              </div>
              {lastExport && lastExport.platform === platform && (
                <div className="jhub-row" style={{ marginTop: 8, padding: '7px 10px', background: 'var(--dsw-alias-bg-layer-2)', borderRadius: 6 }}>
                  <span className="jhub-ok">✓ 已导出到仓库草稿</span>
                  <span className="jhub-mono jhub-muted">{lastExport.path}</span>
                  <span className="jhub-spacer" />
                  <button type="button" className="jhub-btn" onClick={() => openRepoFile?.(lastExport.path)}>在简历仓库中查看 →</button>
                </div>
              )}
            </div>

            <div className="jhub-card">
              <div className="jhub-cardTitle" style={{ marginBottom: 10 }}>基本、优势与技能字段</div>
              <div className="jhub-grid2">
                {(meta.fields || []).map(f => {
                  const val = tplForm.fields?.[f.key] || ''
                  const spanAll = f.multiline
                  return (
                    <div key={f.key} className="jhub-fieldGroup" style={spanAll ? { gridColumn: '1 / -1' } : {}}>
                      <div className="jhub-row" style={{ marginBottom: 5, justifyContent: 'space-between' }}>
                        <label className="jhub-fieldLabel" style={{ marginBottom: 0, color: 'var(--dsw-alias-label-primary)', fontWeight: 500 }}>{f.label}</label>
                        <div className="jhub-row" style={{ gap: 4 }}>
                          <CharBadge len={val.length} max={f.maxChars} />
                          <button type="button" className="jhub-btn jhub-btn-ghost" style={{ minHeight: 24, padding: '0 6px' }} onClick={() => copyText(val)}><Icon name="copy" size={12} />复制</button>
                        </div>
                      </div>
                      {f.multiline ? (
                        <textarea className="jhub-ta" rows={f.key === 'skillsText' ? 9 : 5} value={val} onChange={e => setField(f.key, e.target.value)} placeholder={f.placeholder || ''} />
                      ) : f.options ? (
                        <select className="jhub-select" style={{ width: '100%' }} value={val} onChange={e => setField(f.key, e.target.value)}>
                          {f.options.map(o => <option key={o} value={o}>{o}</option>)}
                          {val && !f.options.includes(val) && <option value={val}>{val}</option>}
                        </select>
                      ) : (
                        <input className="jhub-input" style={{ width: '100%' }} value={val} onChange={e => setField(f.key, e.target.value)} placeholder={f.placeholder || ''} />
                      )}
                      {f.hint && <div className="jhub-tertiary" style={{ marginTop: 4 }}>{f.hint}</div>}
                    </div>
                  )
                })}
              </div>
              <div className="jhub-row" style={{ marginTop: 6 }}>
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('预览模板同步字段', async () => {
                  const p = await apiFetch('/resume/preview', { method: 'POST', body: { platformKey: platform, useTemplate: true, template: tplForm } })
                  setTplSyncPreview(p)
                  return ''
                })}>预览在线填入字段</button>
                <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('在浏览器打开该平台', () => apiFetch('/browser/open-resume', { method: 'POST', body: { platformKey: platform } }))}>在浏览器打开简历页</button>
                <select className="jhub-select" value={fillFieldKey} onChange={e => setFillFieldKey(e.target.value)}>
                  <option value="advantages">CUA 填个人优势</option>
                  <option value="skillsText">CUA 填专业技能</option>
                </select>
                <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => { setTplSyncPreview(null); runAction('按模板填入当前标签', async () => {
                  const r = await apiFetch('/resume/sync-fill', { method: 'POST', body: { platformKey: platform, useTemplate: true, template: tplForm, fieldKey: fillFieldKey } }, { timeoutMs: 90000 })
                  if (r.cuaHandoff) setTplSyncPreview({ results: [], cuaPrompt: r.prompt, note: r.message })
                  else if (r.fields) setTplSyncPreview({ results: r.fields.map(f => ({ ...f, label: meta.fields.find(m => m.key === f.field)?.label || f.field, value: f.value })), note: r.message || '' })
                  return { notice: r.message || '同步完成' }
                }, { timeoutMs: 100000 }) }}>
                  {data.executor?.dryRun ? 'DRY_RUN 预演本模板字段' : 'CUA 填入（默认通道）'}
                </button>
              </div>
              {tplSyncPreview && (
                <div className="jhub-subcard" style={{ marginTop: 10 }}>
                  <div className="jhub-row">
                    <span className="jhub-muted">{tplSyncPreview.note}</span>
                    <span className="jhub-spacer" />
                    {tplSyncPreview.cuaPrompt && <button type="button" className="jhub-btn jhub-btn-primary" onClick={() => copyText(tplSyncPreview.cuaPrompt)}>复制 CUA 填入指令</button>}
                    <button type="button" className="jhub-btn" onClick={() => setTplSyncPreview(null)}>收起</button>
                  </div>
                  {tplSyncPreview.cuaPrompt && <pre className="jhub-codeBox" style={{ marginTop: 8 }}>{tplSyncPreview.cuaPrompt}</pre>}
                  {(tplSyncPreview.results || tplSyncPreview.fields || []).map(f => (
                    <div key={f.field} className="jhub-row" style={{ paddingTop: 6 }}>
                      <span style={{ width: 110 }}>{f.label || f.field}</span>
                      <span className={`jhub-badge ${f.status === 'filled' ? 'jhub-badge-ok' : ''}`}>{f.status ? (f.status === 'filled' ? '已填入' : '未自动填入') : `${f.charCount} 字`}</span>
                      {f.reason && <span className="jhub-muted">{f.reason}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {data.lastCuaFillResults?.results?.length > 0 && (
              <div className="jhub-card">
                <div className="jhub-cardHead">
                  <span className="jhub-cardTitle">最近 CUA 在线简历闭环结果</span>
                  <span className="jhub-muted">由 CUA 结果包自动回传 · {fmtTimeText(data.lastCuaFillResults.updatedAt)}</span>
                  <span className="jhub-spacer" />
                  <Badge tone="ok">自动同步</Badge>
                </div>
                {data.lastCuaFillResults.results.map((r, idx) => {
                  const tone = r.status === 'saved_verified' ? 'ok' : r.status === 'verified_fill_then_cancel' ? 'brand' : r.status === 'skipped' ? '' : 'warn'
                  const label = r.status === 'saved_verified' ? '已保存并验证' : r.status === 'verified_fill_then_cancel' ? '填入验证后已恢复原样' : r.status === 'skipped' ? '已安全跳过' : r.status
                  return (
                    <div key={idx} className="jhub-subcard">
                      <div className="jhub-row">
                        <Badge tone={tone}>{label}</Badge>
                        <strong>{platformLabelText(r.platform)}</strong>
                        <span className="jhub-muted">字段 {r.field}{r.beforeLen !== undefined && r.beforeLen !== null ? ` · 原长 ${r.beforeLen} → 填后 ${r.afterLen}` : ''}</span>
                        {r.triggerLabel && <span className="jhub-tertiary">入口：{r.triggerLabel}</span>}
                      </div>
                      <div className="jhub-muted" style={{ marginTop: 4 }}>{r.message}</div>
                      {r.screenshotFiles?.length > 0 && (
                        <div className="jhub-row" style={{ marginTop: 6, alignItems: 'flex-start' }}>
                          {r.screenshotFiles.map(f => (
                            <a key={f} href={`/api/dsh-job-hub/screenshot?file=${encodeURIComponent(f)}`} target="_blank" rel="noopener noreferrer" title="点击放大截图">
                              <img className="jhub-shotThumb" src={`/api/dsh-job-hub/screenshot?file=${encodeURIComponent(f)}`} alt={`${r.platform} CUA 截图`} loading="lazy" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <div className="jhub-card">
              <div className="jhub-cardHead">
                <span className="jhub-cardTitle">项目经历逐栏草稿（{tplForm.projects?.length || 0} 条）</span>
                <span className="jhub-muted">描述参考上限 {meta.projectDescMax} 字 · 业绩参考上限 {meta.projectAchievementMax} 字</span>
                <span className="jhub-spacer" />
                {(tplForm.projects?.length || 0) < 5 && (
                  <button type="button" className="jhub-btn" onClick={() => { setTplForm(f => ({ ...f, projects: [...(f.projects || []), { name: '', role: '', period: '', link: '', description: '', achievement: '' }] })); setTplDirty(true) }}><Icon name="plus" size={13} />添加项目槽位</button>
                )}
              </div>
              {(tplForm.projects || []).map((p, idx) => (
                <div key={idx} className="jhub-subcard" style={{ marginBottom: 10 }}>
                  <div className="jhub-row" style={{ marginBottom: 8 }}>
                    <strong>项目 {idx + 1}</strong>
                    {projectReplacements.length > 0 && (
                      <select className="jhub-select" value="" onChange={e => {
                        const rp = projectReplacements[Number(e.target.value)]
                        if (rp) setProjectSlot(idx, projectToSlot(rp, meta))
                      }}>
                        <option value="">从定稿仓项目库替换…</option>
                        {projectReplacements.map((rp, ri) => <option key={ri} value={ri}>{rp.name}</option>)}
                      </select>
                    )}
                    <span className="jhub-spacer" />
                    {(tplForm.projects || []).length > 1 && (
                      <button type="button" className="jhub-btn jhub-btn-ghost jhub-err" onClick={() => { setTplForm(f => ({ ...f, projects: f.projects.filter((_, i) => i !== idx) })); setTplDirty(true) }}>移除此槽位</button>
                    )}
                  </div>
                  <div className="jhub-grid2">
                    <input className="jhub-input" placeholder="项目名称" value={p.name || ''} onChange={e => setProjectField(idx, 'name', e.target.value)} />
                    <input className="jhub-input" placeholder="项目角色" value={p.role || ''} onChange={e => setProjectField(idx, 'role', e.target.value)} />
                    <input className="jhub-input" placeholder="起止时间（如 2026.09–2026.12）" value={p.period || ''} onChange={e => setProjectField(idx, 'period', e.target.value)} />
                    <input className="jhub-input" placeholder="项目链接（仅已验证公开链接，可留空）" value={p.link || ''} onChange={e => setProjectField(idx, 'link', e.target.value)} />
                  </div>
                  <div className="jhub-fieldGroup" style={{ marginTop: 8 }}>
                    <div className="jhub-row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                      <span className="jhub-muted">项目描述</span>
                      <div className="jhub-row" style={{ gap: 4 }}><CharBadge len={(p.description || '').length} max={meta.projectDescMax} /><button type="button" className="jhub-btn jhub-btn-ghost" onClick={() => copyText(p.description || '')}>复制</button></div>
                    </div>
                    <textarea className="jhub-ta" rows={7} value={p.description || ''} onChange={e => setProjectField(idx, 'description', e.target.value)} />
                  </div>
                  <div className="jhub-fieldGroup" style={{ marginBottom: 0 }}>
                    <div className="jhub-row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                      <span className="jhub-muted">项目业绩（可选）</span>
                      <div className="jhub-row" style={{ gap: 4 }}><CharBadge len={(p.achievement || '').length} max={meta.projectAchievementMax} /><button type="button" className="jhub-btn jhub-btn-ghost" onClick={() => copyText(p.achievement || '')}>复制</button></div>
                    </div>
                    <textarea className="jhub-ta" rows={2} value={p.achievement || ''} onChange={e => setProjectField(idx, 'achievement', e.target.value)} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )

  function setProjectSlot(idx, slot) {
    setTplForm(f => ({ ...f, projects: (f.projects || []).map((p, i) => i === idx ? slot : p) }))
    setTplDirty(true)
  }
}
