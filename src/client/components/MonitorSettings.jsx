import React, { useEffect, useRef, useState } from 'react'
import { apiFetch, fmtTime, platformLabel } from '../api.js'
import { monitorPresetSpec, describeMonitorFilters, HOT5_CITY_CODE, HOT5_CITY_LABEL } from '../job-filters.js'
import { exportCityCostCsv, parseCityCostCsv, DEFAULT_CITY_COSTS } from '../../../lib/city-cost.js'
import { normalizeWeights } from '../../../lib/rank.js'

export function MonitorSettings({ data, runAction, busy }) {
  const ex = data.executor || {}
  const [monKind, setMonKind] = useState('job51')
  const [monCity, setMonCity] = useState('__hot5__')
  const [monPreset, setMonPreset] = useState('intern')
  const [monDays, setMonDays] = useState('14')
  const [monKw, setMonKw] = useState('')
  const [srcForm, setSrcForm] = useState({ name: '', kind: 'rss', url: '', platform: 'rss', linkPattern: '' })
  const [profileForm, setProfileForm] = useState({ selfIntro: '', keywords: '', cities: '', salaryMinK: 0, excludeKeywords: '', excludeCompanies: '' })
  const [weights, setWeights] = useState({ tech: 0.35, salary: 0.25, city: 0.2, hc: 0.1, deadline: 0.1 })
  const [aiForm, setAiForm] = useState({ ollamaUrl: 'http://127.0.0.1:11434', embedModel: 'qwen3-embedding:0.6b', chatModel: 'qwen3.5:4b' })
  const [selectorsText, setSelectorsText] = useState('')
  const [cityDraft, setCityDraft] = useState({})
  const [csvImportPreview, setCsvImportPreview] = useState(null)
  const csvFileInputRef = useRef(null)

  const settingsFingerprint = JSON.stringify([
    data.profile, data.rankWeights, data.aiSettings, ex.platformSelectors,
    (data.cityTable || []).map(c => `${c.city}:${c.rentYuan}:${c.livingYuan}:${c.index}:${c.note || ''}`).join('|'),
  ])
  useEffect(() => {
    const p = data.profile || {}
    setProfileForm({
      selfIntro: p.selfIntro || '', keywords: (p.keywords || []).join(', '), cities: (p.cities || []).join(', '),
      salaryMinK: p.salaryMinK ?? 0, excludeKeywords: (p.excludeKeywords || []).join(', '), excludeCompanies: (p.excludeCompanies || []).join(', '),
    })
    setWeights(data.rankWeights || weights)
    setAiForm(data.aiSettings || aiForm)
    setSelectorsText(JSON.stringify(ex.platformSelectors || {}, null, 2))
    const d = {}
    for (const c of data.cityTable || []) d[c.city] = { rentYuan: c.rentYuan, livingYuan: c.livingYuan, index: c.index, note: c.note || '' }
    setCityDraft(d)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsFingerprint])

  const splitList = s => String(s || '').split(/[,，\n]/).map(x => x.trim()).filter(Boolean)
  const catalog = data.platformCatalog || []
  const monMeta = catalog.find(c => c.kind === monKind) || catalog[0]
  const cooldowns = data.platformCooldown || {}
  const nowMs = Date.now()

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        <div className="jhub-card">
          <strong>排名与匹配权重</strong> <span className="jhub-muted">（输入相对权重即可，保存时自动归一化，立即作用于所有岗位）</span>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            {[['tech', '技术匹配'], ['salary', '薪资水平'], ['city', '城市性价比'], ['hc', 'HC 信号'], ['deadline', '截止时效']].map(([k, label]) => (
              <label key={k} className="jhub-row" style={{ gap: 4 }}>
                <span className="jhub-muted">{label}</span>
                <input className="jhub-input" type="number" step="0.05" min="0" max="1" style={{ width: 64 }} value={weights[k]} onChange={e => setWeights(w => ({ ...w, [k]: Number(e.target.value) }))} />
              </label>
            ))}
            <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('保存排名权重', () => apiFetch('/rank-weights', { method: 'POST', body: { weights } }))}>保存并重排</button>
          </div>
          {(() => {
            const norm = normalizeWeights(weights)
            const dims = [['tech', '技术匹配', '#a78bfa'], ['salary', '薪资水平', '#60a5fa'], ['city', '城市性价比', '#34d399'], ['hc', 'HC 信号', '#f59e0b'], ['deadline', '截止时效', '#f87171']]
            return (
              <div>
                <div className="jhub-weightBar" title="归一化后的实际权重占比（与后端保存口径一致）">
                  {dims.map(([k, label, color]) => (
                    <div key={k} className="jhub-weightSeg" style={{ width: `${(norm[k] || 0) * 100}%`, background: color }} title={`${label} ${(norm[k] * 100).toFixed(1)}%`} />
                  ))}
                </div>
                <div className="jhub-weightLegend">
                  {dims.map(([k, label, color]) => (
                    <span key={k}><i className="jhub-legendSwatch" style={{ background: color }} />{label} <b>{Math.round((norm[k] || 0) * 100)}%</b></span>
                  ))}
                </div>
              </div>
            )
          })()}
        </div>

        <div className="jhub-card">
          <div className="jhub-row">
            <strong>城市消费指数参考表（2025—2026 校准估算，可编辑 / 可导入导出 CSV）</strong>
            <span className="jhub-muted">口径：普通打工人整租一居月租 + 不含房租日常开销；消费指数上海≈100。保存后立即重算岗位城市性价比与月结余。</span>
          </div>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('导出城市消费 CSV', async () => {
              const csvText = exportCityCostCsv(data.cityTable || [])
              const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `城市消费指数参考表-${new Date().toISOString().slice(0, 10)}.csv`
              document.body.appendChild(a)
              a.click()
              a.remove()
              setTimeout(() => URL.revokeObjectURL(url), 1000)
              return `已导出 ${(data.cityTable || []).length} 个城市 CSV（UTF-8 BOM，可直接用 Excel 打开）`
            })}>导出 CSV</button>
            <button className="jhub-btn" disabled={!!busy} onClick={() => csvFileInputRef.current?.click()}>导入 CSV</button>
            <input type="file" accept=".csv,text/csv" style={{ display: 'none' }} ref={csvFileInputRef} onChange={async e => {
              const file = e.target.files && e.target.files[0]
              e.target.value = ''
              if (!file) return
              if (file.size > 512 * 1024) { setCsvImportPreview({ fileName: file.name, rows: [], errors: ['CSV 文件超过 512KB 上限'] }); return }
              try {
                const text = await file.text()
                const parsed = parseCityCostCsv(text)
                setCsvImportPreview({ fileName: file.name, rows: parsed.rows, errors: parsed.errors })
              } catch (err) {
                setCsvImportPreview({ fileName: file.name, rows: [], errors: [String(err.message || err)] })
              }
            }} />
            <span className="jhub-muted" style={{ fontSize: 11 }}>CSV 列：城市,一居月租参考(元),日常开销参考(元),消费指数,说明（合并更新 CSV 中出现的城市）</span>
            <span className="jhub-spacer" />
            <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('恢复校准默认表', async () => {
              const overrides = {}
              for (const c of DEFAULT_CITY_COSTS) overrides[c.city] = { rentYuan: c.rentYuan, livingYuan: c.livingYuan, index: c.index, tier: c.tier, note: c.note }
              await apiFetch('/city-cost', { method: 'POST', body: { overrides } })
              setCsvImportPreview(null)
              return '已恢复 2025—2026 校准默认 25 城消费表'
            })}>恢复校准默认表</button>
          </div>

          {csvImportPreview && (
            <div className="jhub-subcard" style={{ marginTop: 8 }}>
              <div className="jhub-row">
                <span className="jhub-badge">CSV 导入预览</span>
                <strong>{csvImportPreview.fileName}</strong>
                <span className="jhub-muted">有效 {csvImportPreview.rows.length} 行{csvImportPreview.errors.length ? ` / 错误 ${csvImportPreview.errors.length} 行` : ''}</span>
                <span className="jhub-spacer" />
                <button className="jhub-btn" onClick={() => setCsvImportPreview(null)}>取消</button>
                <button className="jhub-btn jhub-btn-primary" disabled={!!busy || !csvImportPreview.rows.length} onClick={() => runAction('导入城市消费 CSV', async () => {
                  const res = await apiFetch('/city-cost/import-csv', { method: 'POST', body: { rows: csvImportPreview.rows } })
                  const warn = res.errors?.length ? `，跳过错误行 ${res.errors.length} 条` : ''
                  setCsvImportPreview(null)
                  return `CSV 导入成功：更新 ${res.imported} 个城市${warn}，已重算城市分与月结余`
                })}>确认导入 {csvImportPreview.rows.length} 城</button>
              </div>
              {csvImportPreview.errors.length > 0 && (
                <div className="jhub-err" style={{ marginTop: 6, fontSize: 12 }}>
                  {csvImportPreview.errors.slice(0, 8).map((e, i) => <div key={i}>{e}</div>)}
                  {csvImportPreview.errors.length > 8 && <div>…另有 {csvImportPreview.errors.length - 8} 条错误</div>}
                </div>
              )}
            </div>
          )}

          <div className="jhub-scroll" style={{ marginTop: 8, maxHeight: 340, overflowY: 'auto' }}>
            <table className="jhub-table">
              <thead><tr><th>城市</th><th>一居月租参考(元)</th><th>日常开销(不含房租,元)</th><th>消费指数</th><th style={{ minWidth: 260 }}>数据依据与说明</th></tr></thead>
              <tbody>
                {(data.cityTable || []).map(c => {
                  const d = cityDraft[c.city] || { rentYuan: c.rentYuan, livingYuan: c.livingYuan, index: c.index, note: c.note || '' }
                  return (
                    <tr key={c.city}>
                      <td><strong>{c.city}</strong></td>
                      <td><input className="jhub-input" type="number" style={{ width: 88 }} value={d.rentYuan} onChange={e => setCityDraft(s => ({ ...s, [c.city]: { ...d, rentYuan: Number(e.target.value) } }))} /></td>
                      <td><input className="jhub-input" type="number" style={{ width: 88 }} value={d.livingYuan} onChange={e => setCityDraft(s => ({ ...s, [c.city]: { ...d, livingYuan: Number(e.target.value) } }))} /></td>
                      <td><input className="jhub-input" type="number" style={{ width: 70 }} value={d.index} onChange={e => setCityDraft(s => ({ ...s, [c.city]: { ...d, index: Number(e.target.value) } }))} /></td>
                      <td><input className="jhub-input" style={{ width: '100%', minWidth: 240 }} value={d.note || ''} onChange={e => setCityDraft(s => ({ ...s, [c.city]: { ...d, note: e.target.value } }))} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('保存城市消费表', async () => {
              const overrides = {}
              for (const [city, v] of Object.entries(cityDraft)) overrides[c.city] = { ...v, tier: (data.cityTable.find(x => x.city === city) || {}).tier || '自定义' }
              await apiFetch('/city-cost', { method: 'POST', body: { overrides } })
              return '城市消费指数已保存并重算所有岗位城市分与月结余'
            })}>保存城市消费表</button>
            <span className="jhub-muted">注：手动修改数字后点「保存城市消费表」生效；CSV 导入在预览确认后直接生效。</span>
          </div>
        </div>

        <div className="jhub-card">
          <div className="jhub-row">
            <strong>本地 Ollama AI 设置（语义匹配与简历/话术润色）</strong>
            <span className="jhub-spacer" />
            <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('检测 Ollama', async () => {
              const h = await apiFetch('/ai/health')
              return h.ok ? `Ollama 在线：${h.url} · 嵌入 ${h.embedModel} · 对话 ${h.chatModel}` : `Ollama 离线：${h.error}`
            })}>检测连接</button>
          </div>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <input className="jhub-input" style={{ width: 200 }} value={aiForm.ollamaUrl} onChange={e => setAiForm(f => ({ ...f, ollamaUrl: e.target.value }))} placeholder="http://127.0.0.1:11434" />
            <input className="jhub-input" style={{ width: 180 }} value={aiForm.embedModel} onChange={e => setAiForm(f => ({ ...f, embedModel: e.target.value }))} placeholder="嵌入模型" />
            <input className="jhub-input" style={{ width: 150 }} value={aiForm.chatModel} onChange={e => setAiForm(f => ({ ...f, chatModel: e.target.value }))} placeholder="对话模型" />
            <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('保存 AI 设置', () => apiFetch('/ai/settings', { method: 'POST', body: aiForm }))}>保存</button>
          </div>
          <div className="jhub-muted" style={{ marginTop: 6 }}>仅允许本机回环地址，简历文本不会发送到外部服务；Ollama 离线时关键词匹配、排名与所有基础功能照常使用。</div>
        </div>

        <div className="jhub-card">
          <strong>筛选打分偏好（用于入库粗筛分）</strong>
          <div className="jhub-kv">
            <span className="jhub-muted">一句话简介</span><input className="jhub-input" value={profileForm.selfIntro} onChange={e => setProfileForm(f => ({ ...f, selfIntro: e.target.value }))} />
            <span className="jhub-muted">目标关键词</span><input className="jhub-input" value={profileForm.keywords} onChange={e => setProfileForm(f => ({ ...f, keywords: e.target.value }))} />
            <span className="jhub-muted">目标城市</span><input className="jhub-input" value={profileForm.cities} onChange={e => setProfileForm(f => ({ ...f, cities: e.target.value }))} />
            <span className="jhub-muted">最低薪资(K)</span><input className="jhub-input" type="number" value={profileForm.salaryMinK} onChange={e => setProfileForm(f => ({ ...f, salaryMinK: Number(e.target.value) }))} />
            <span className="jhub-muted">排除关键词</span><input className="jhub-input" value={profileForm.excludeKeywords} onChange={e => setProfileForm(f => ({ ...f, excludeKeywords: e.target.value }))} />
            <span className="jhub-muted">排除公司</span><input className="jhub-input" value={profileForm.excludeCompanies} onChange={e => setProfileForm(f => ({ ...f, excludeCompanies: e.target.value }))} />
          </div>
          <button className="jhub-btn jhub-btn-primary" style={{ marginTop: 8 }} disabled={!!busy} onClick={() => runAction('保存筛选偏好', () => apiFetch('/profile', { method: 'POST', body: { profile: {
            selfIntro: profileForm.selfIntro, salaryMinK: profileForm.salaryMinK,
            keywords: splitList(profileForm.keywords), cities: splitList(profileForm.cities),
            excludeKeywords: splitList(profileForm.excludeKeywords), excludeCompanies: splitList(profileForm.excludeCompanies),
          } } }))}>保存并重算粗筛分</button>
        </div>

        <div className="jhub-card">
          <div className="jhub-cardHead">
            <strong className="jhub-cardTitle">浏览器平台监控（原生 CDP 隔离浏览器通道）</strong>
            <span className="jhub-muted">自动拉起独立监控 Edge（仅回环端口、独立 profile），在页面内直取接口完整 JD 与链接，无需 WebBridge。需登录平台（如 Boss）请先在隔离监控窗口人工登录一次。</span>
          </div>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <select className="jhub-select" value={monKind} onChange={e => { setMonKind(e.target.value); if (e.target.value !== 'job51') setMonCity(e.target.value === 'yingjiesheng' ? '全国' : Object.keys((catalog.find(c => c.kind === e.target.value) || { cities: { 上海: '' } }).cities)[0]) }}>
              {catalog.map(c => <option key={c.kind} value={c.kind}>{c.label}（{c.mode === 'api' ? '接口模式' : '列表模式'}）</option>)}
            </select>
            <select className="jhub-select" value={monCity} onChange={e => setMonCity(e.target.value)}>
              {monKind === 'job51' && <option value="__hot5__">{HOT5_CITY_LABEL}</option>}
              {monMeta && Object.keys(monMeta.cities).map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <select className="jhub-select" value={monPreset} onChange={e => setMonPreset(e.target.value)}>
              <option value="intern">实习本科</option>
              {['job51', 'yingjiesheng', 'zhilian', 'liepin'].includes(monKind) && <option value="campus">应届本科</option>}
              <option value="none">不限经验/学历</option>
            </select>
            <select className="jhub-select" value={monDays} onChange={e => setMonDays(e.target.value)}>
              <option value="7">近7天发布</option>
              <option value="14">近14天发布</option>
              <option value="30">近30天发布</option>
              <option value="0">不限发布天数</option>
            </select>
            <input className="jhub-input" placeholder="搜索关键词" value={monKw} onChange={e => setMonKw(e.target.value)} />
            <button className="jhub-btn jhub-btn-primary" disabled={!!busy || !monKw.trim()} onClick={() => runAction('保存监控', async () => {
              const spec = monitorPresetSpec(monKind, monPreset)
              const mergedSpec = { ...spec, extraParams: { ...spec.extraParams, ...(monKind === 'job51' ? { sortType: '1' } : {}) }, maxPublishAgeDays: Number(monDays) || 0 }
              const cityFields = monKind === 'job51' && monCity === '__hot5__' ? { city: HOT5_CITY_LABEL, cityCode: HOT5_CITY_CODE } : { city: monCity }
              await apiFetch('/monitors', { method: 'POST', body: { monitors: [...(data.monitors || []), { kind: monKind, keyword: monKw.trim(), ...cityFields, ...mergedSpec }] } })
              setMonKw('')
            })}>添加监控</button>
            <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('串行采集全部已启用监控', () => apiFetch('/monitors/run', { method: 'POST', body: {} }, { timeoutMs: 240000 }))}>串行采集全部</button>
          </div>
          {(data.monitors || []).map(m => {
            const h = (data.monitorHealth || {})[m.id]
            const filterLabels = describeMonitorFilters(m)
            return (
              <div key={m.id} className="jhub-subcard">
                <div className="jhub-row">
                  <span className="jhub-badge">{platformLabel(m.kind)}</span>
                  <strong>{m.keyword}</strong>
                  <span className="jhub-muted">{m.city} · {m.pages}页</span>
                  {filterLabels.map(l => <span key={l} className="jhub-badge jhub-badge-brand">{l}</span>)}
                  {m.enabled === false && <span className="jhub-badge">已停用</span>}
                  <span className="jhub-spacer" />
                  <button className="jhub-btn" disabled={!!busy} onClick={() => runAction(m.enabled === false ? '启用监控' : '停用监控', () => apiFetch('/monitors', { method: 'POST', body: { monitors: (data.monitors || []).map(x => x.id === m.id ? { ...m, enabled: m.enabled === false } : x) } }))}>{m.enabled === false ? '启用' : '停用'}</button>
                  <button className="jhub-btn" disabled={!!busy} onClick={() => runAction(`只读采集 ${m.name}`, () => apiFetch('/monitors/run', { method: 'POST', body: { monitorId: m.id, force: false } }, { timeoutMs: 120000 }))}>只读采集</button>
                  <button className="jhub-btn" disabled={!!busy} onClick={() => runAction(`强制采集 ${m.name}`, () => apiFetch('/monitors/run', { method: 'POST', body: { monitorId: m.id, force: true } }, { timeoutMs: 120000 }))}>强制采集</button>
                  <button className="jhub-btn jhub-btn-danger" disabled={!!busy} onClick={() => runAction('删除监控', () => apiFetch('/monitors', { method: 'POST', body: { monitors: data.monitors.filter(x => x.id !== m.id) } }))}>删除</button>
                </div>
                {h && <div className="jhub-muted" style={{ marginTop: 4 }}>最近 {fmtTime(h.lastRunTime)}：{h.ok === false ? <span className="jhub-err">{h.error || h.reason}</span> : `抓取 ${h.fetched ?? '-'} / 新增 ${h.inserted ?? 0} / 去重 ${h.duplicates ?? 0} / 兜底过滤 ${h.filtered ?? 0}`}</div>}
              </div>
            )
          })}
          {Object.entries(cooldowns).filter(([, cd]) => Number(cd.until) > nowMs).map(([kind, cd]) => (
            <div key={kind} className="jhub-banner" style={{ margin: '8px 0 0' }}>
              {platformLabel(kind)} 风控冷却（L{cd.level}）：{cd.reason}，至 {fmtTime(cd.until)}
              <button className="jhub-btn" style={{ marginLeft: 8 }} onClick={() => runAction('解除冷却', () => apiFetch('/monitors/reset-cooldown', { method: 'POST', body: { kind } }))}>确认正常并解除</button>
            </div>
          ))}
        </div>

        <div className="jhub-card">
          <strong>RSS / JSON / 网页源</strong>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <input className="jhub-input" placeholder="名称" value={srcForm.name} onChange={e => setSrcForm(s => ({ ...s, name: e.target.value }))} />
            <select className="jhub-select" value={srcForm.kind} onChange={e => setSrcForm(s => ({ ...s, kind: e.target.value }))}><option value="rss">RSS</option><option value="json">公开JSON</option><option value="html">网页</option></select>
            <input className="jhub-input" style={{ flex: 1, minWidth: 200 }} placeholder="https://…" value={srcForm.url} onChange={e => setSrcForm(s => ({ ...s, url: e.target.value }))} />
            <button className="jhub-btn jhub-btn-primary" disabled={!!busy || !srcForm.url} onClick={() => runAction('添加 RSS 源', async () => {
              await apiFetch('/sources', { method: 'POST', body: { sources: [...(data.sources || []), srcForm] } })
              setSrcForm({ name: '', kind: 'rss', url: '', platform: 'rss', linkPattern: '' })
            })}>添加</button>
            <button className="jhub-btn" disabled={!!busy} onClick={() => runAction('采集全部 RSS', () => apiFetch('/collect', { method: 'POST', body: {} }, { timeoutMs: 120000 }))}>采集全部</button>
          </div>
          {(data.sources || []).map(s => (
            <div key={s.id} className="jhub-subcard jhub-row">
              <span className="jhub-badge">{s.kind === 'rss' ? 'RSS' : s.kind === 'json' ? 'JSON' : 'HTML'}</span><strong>{s.name}</strong><span className="jhub-muted" style={{ flex: 1 }}>{s.url}</span>
              <button className="jhub-btn" disabled={!!busy} onClick={() => runAction(`采集 ${s.name}`, () => apiFetch('/collect', { method: 'POST', body: { sourceId: s.id, force: true } }))}>采集</button>
              <button className="jhub-btn jhub-btn-danger" disabled={!!busy} onClick={() => runAction('删除源', () => apiFetch('/sources', { method: 'POST', body: { sources: data.sources.filter(x => x.id !== s.id) } }))}>删除</button>
            </div>
          ))}
        </div>

        <div className="jhub-card">
          <strong>安全与执行模式</strong>
          <div className="jhub-row" style={{ marginTop: 8 }}>
            <span className={`jhub-badge ${ex.dryRun ? 'jhub-ok' : 'jhub-warn'}`}>{ex.dryRun ? 'DRY_RUN 模拟模式' : 'LIVE 真实浏览器'}</span>
            <span className="jhub-badge jhub-badge-brand">{ex.transport === 'cua' ? '默认通道：CUA（原生电脑操作）' : `默认通道：${ex.transport || 'webbridge'}`}</span>
            {ex.dryRun
              ? <button className="jhub-btn jhub-btn-danger" disabled={!!busy} onClick={() => {
                  if (window.confirm('切换为 LIVE 后，浏览器填入与简历同步会操作你当前的真实浏览器页面（仍需你确认后点击，且绝不自动点发送/保存）。确认切换？')) runAction('切换 LIVE', () => apiFetch('/control', { method: 'POST', body: { action: 'set_dry_run', dryRun: false } }))
                }}>切换为 LIVE（二次确认）</button>
              : <button className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('切回 DRY_RUN', () => apiFetch('/control', { method: 'POST', body: { action: 'set_dry_run', dryRun: true } }))}>切回 DRY_RUN</button>}
            <span className="jhub-muted">当日 LIVE 成功 {ex.dailyCount || 0}/{ex.dailyLimit} · 连续失败 {ex.consecutiveFailures || 0} · 最小间隔 {Math.round((ex.minIntervalMs || 0) / 1000)}s</span>
          </div>
          <details style={{ marginTop: 10 }}>
            <summary className="jhub-muted" style={{ cursor: 'pointer' }}>平台半自动选择器 JSON（Boss 已预置；绝不点发送）</summary>
            <textarea className="jhub-ta" rows={6} style={{ fontFamily: 'monospace', marginTop: 6 }} value={selectorsText} onChange={e => setSelectorsText(e.target.value)} />
            <button className="jhub-btn" style={{ marginTop: 4 }} onClick={() => runAction('保存选择器', () => apiFetch('/selectors', { method: 'POST', body: { platformSelectors: JSON.parse(selectorsText) } }))}>保存选择器</button>
          </details>
        </div>

        <div className="jhub-card">
          <strong>审计日志（最新 80 条）</strong>
          {(data.audit || []).map(a => (
            <div key={a.id} className="jhub-subcard" style={{ padding: '5px 10px', fontSize: 12 }}>
              <div className="jhub-row"><span className="jhub-muted">{fmtTime(a.createTime)}</span><strong>{a.event}</strong><span className="jhub-badge">actor={a.actor}</span><span className="jhub-muted">{a.taskId ? a.taskId.slice(0, 8) : ''}</span></div>
              {a.detail && Object.keys(a.detail).length > 0 && <div className="jhub-muted" style={{ wordBreak: 'break-all' }}>{JSON.stringify(a.detail).slice(0, 260)}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
