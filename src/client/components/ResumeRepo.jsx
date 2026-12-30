import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { apiFetch, fmtTime, copyText } from '../api.js'
import { Icon } from '../icons.jsx'
import { Badge } from './common.jsx'
import { MarkdownView, DiffView } from '../markdown.jsx'

const GROUP_SECTIONS = [
  { key: 'truth', title: '定稿真源', sub: 'AI 维护 · 插件内只读', icon: 'resume' },
  { key: 'pdf', title: '已导出 PDF', sub: '与整版样张对应', icon: 'pdf' },
  { key: 'drafts', title: '候选草稿与平台模板', sub: '可直接在线编辑', icon: 'edit' },
  { key: 'findings', title: '技术素材发现', sub: '项目事实来源', icon: 'file' },
  { key: 'platforms', title: '平台模板目录', sub: '可选目录', icon: 'folder' },
  { key: 'assets', title: '素材附件', sub: '照片等', icon: 'image' },
  { key: 'docs', title: '说明文档', sub: '治理规则', icon: 'file' },
]

function GitBadge({ status }) {
  if (!status) return null
  if (status === '??') return <span className="jhub-gitBadge jhub-gitNew" title="未跟踪新文件">U</span>
  if (status === 'D') return <span className="jhub-gitBadge jhub-gitDel" title="工作区已删除">D</span>
  if (status === 'A') return <span className="jhub-gitBadge jhub-gitNew" title="新加入暂存">A</span>
  return <span className="jhub-gitBadge jhub-gitM" title={`Git 变更：${status}`}>{status}</span>
}

function joinRepoAbs(rootDir, rel) {
  return `${String(rootDir || '').replace(/\\/g, '/').replace(/\/$/, '')}/${rel}`
}

export function ResumeRepo({ data, runAction, busy, openResumeTemplate, initialPath, onConsumeInitialPath }) {
  const [overview, setOverview] = useState(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [repoError, setRepoError] = useState('')
  const [selectedPath, setSelectedPath] = useState('')
  const [mobileSelected, setMobileSelected] = useState(false)
  const [file, setFile] = useState(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [fileError, setFileError] = useState('')
  const [viewTab, setViewTab] = useState('preview')
  const [diff, setDiff] = useState({ diff: '', note: '' })
  const [editMode, setEditMode] = useState(false)
  const [draftText, setDraftText] = useState('')
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState({ 'agent/drafts/assets': true })

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true)
    setRepoError('')
    try {
      const ov = await apiFetch('/repo/overview')
      setOverview(ov)
      return ov
    } catch (e) {
      setRepoError(e.message)
      return null
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  useEffect(() => { loadOverview() }, [loadOverview])

  useEffect(() => {
    if (initialPath) {
      setSelectedPath(initialPath)
      setMobileSelected(true)
      onConsumeInitialPath?.()
    }
  }, [initialPath, onConsumeInitialPath])

  // Default selection: active resume markdown from handwritten truth source.
  useEffect(() => {
    if (!overview || selectedPath) return
    const activeVariant = data.resumeProfile?.variant || overview.defaultVariant || 'agent'
    const summaryItem = (data.resumeVariants?.items || []).find(i => i.key === activeVariant) || data.resumeVariants?.items?.[0]
    const candidate = summaryItem?.relPath || overview.files?.find(f => f.group === 'truth' && /resume-.*\.md$/i.test(f.name))?.path || overview.files?.[0]?.path
    if (candidate) setSelectedPath(candidate)
  }, [overview, selectedPath, data.resumeProfile?.variant, data.resumeVariants])

  const selectedFileMeta = useMemo(() => (overview?.files || []).find(f => f.path === selectedPath) || null, [overview, selectedPath])

  useEffect(() => {
    let alive = true
    if (!selectedPath) { setFile(null); return }
    if (selectedFileMeta === null && !(overview?.changes || []).some(c => c.path === selectedPath)) {
      // Allow deleted tracked files to still load diff, but readFile will 404 cleanly.
    }
    setFileLoading(true)
    setFileError('')
    setEditMode(false)
    apiFetch(`/repo/file?path=${encodeURIComponent(selectedPath)}`)
      .then(f => {
        if (!alive) return
        setFile(f)
        setDraftText(f.content || '')
        setViewTab('preview')
      })
      .catch(e => { if (alive) { setFile(null); setFileError(e.message) } })
      .finally(() => { if (alive) setFileLoading(false) })
    return () => { alive = false }
  }, [selectedPath])

  useEffect(() => {
    let alive = true
    if (viewTab !== 'diff' || !selectedPath || (file && file.kind !== 'text')) return
    apiFetch(`/repo/diff?path=${encodeURIComponent(selectedPath)}`)
      .then(d => { if (alive) setDiff(d) })
      .catch(e => { if (alive) setDiff({ diff: '', note: e.message }) })
    return () => { alive = false }
  }, [viewTab, selectedPath, file?.kind, file?.sha256])

  const treeGroups = useMemo(() => {
    if (!overview) return []
    const q = query.trim().toLowerCase()
    const files = (overview.files || []).filter(f => !q || f.path.toLowerCase().includes(q))
    return GROUP_SECTIONS.map(sec => {
      const groupFiles = files.filter(f => f.group === sec.key)
      if (!groupFiles.length) return null
      const byDir = new Map()
      for (const f of groupFiles) {
        const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
        if (!byDir.has(dir)) byDir.set(dir, [])
        byDir.get(dir).push(f)
      }
      const dirs = [...byDir.keys()].sort()
      return { ...sec, count: groupFiles.length, dirtyCount: groupFiles.filter(f => f.gitStatus).length, dirs: dirs.map(d => ({ dir: d, files: byDir.get(d) })) }
    }).filter(Boolean)
  }, [overview, query])

  const confirmDiscard = () => !(editMode && file?.kind === 'text' && draftText !== (file.content || '')) || window.confirm('当前草稿有未保存的修改，继续操作将丢弃这些修改。确定继续？')
  const switchTab = (t) => {
    if (!confirmDiscard()) return
    setEditMode(false)
    setViewTab(t)
  }

  const openFile = (p, showMobile = true) => {
    if (!confirmDiscard()) return
    setSelectedPath(p)
    if (showMobile) setMobileSelected(true)
    setViewTab('preview')
  }

  const saveDraft = () => runAction('保存简历仓草稿', async () => {
    const saved = await apiFetch('/repo/save', { method: 'POST', body: { path: file.path, content: draftText, expectedSha256: file.sha256 } })
    setFile(f => ({ ...f, sha256: saved.sha256, mtime: saved.mtime, size: saved.size }))
    setEditMode(false)
    await loadOverview()
    return `已保存到 ${saved.path}（插件未执行 git commit/push，请核对后自行提交）`
  })

  const isDirty = file?.kind === 'text' && editMode && draftText !== (file.content || '')
  const ov = overview
  const remoteHref = ov?.remoteUrl && ov.remoteUrl.startsWith('https://') ? ov.remoteUrl : ''

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ flex: 'none', padding: '10px 18px', borderBottom: '.5px solid var(--dsw-alias-border-l1)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <div className="jhub-brandGlyph"><Icon name="git" size={15} /></div>
        <strong>{ov?.repoName || '简历仓库'}</strong>
        {ov?.branch && <Badge tone="brand"><Icon name="git" size={11} />{ov.branch}</Badge>}
        {ov?.head && <span className="jhub-mono jhub-muted">{ov.head}</span>}
        {remoteHref && <a className="jhub-link" style={{ fontSize: 12 }} href={remoteHref} target="_blank" rel="noopener noreferrer">GitHub 公开仓 ↗</a>}
        {ov && (
          <span className="jhub-muted">
            · {ov.files?.length || 0} 个文件 · 未提交变更 <strong className={ov.dirtyCount ? 'jhub-warn' : ''}>{ov.dirtyCount}</strong>
          </span>
        )}
        <span className="jhub-spacer" />
        <button type="button" className="jhub-btn" title="从定稿仓拉取当前画像对应版本（会重算岗位匹配）；平台模板需到「简历与模板」重新生成底稿" disabled={!!busy || !data.resumeVariants?.items?.length}
          onClick={() => runAction('从定稿仓同步简历', () => apiFetch('/resume/import-repo', { method: 'POST', body: { variant: data.resumeProfile?.variant || 'agent' } }).then(r => ({ notice: `已把「${r.title}」同步到匹配画像（技能 ${r.resumeProfile.skills.length} 项，岗位匹配分已重算）；平台模板需到「简历与模板」重新生成底稿` })))}>
          <Icon name="sync" size={13} />同步{(data.resumeProfile?.variant || 'agent') === 'java' ? ' Java 保底 ' : ' Agent 主投 '}到匹配画像
        </button>
        <button type="button" className="jhub-btn" disabled={overviewLoading} onClick={() => {
          if (!confirmDiscard()) return
          setEditMode(false)
          loadOverview()
          if (selectedPath) apiFetch(`/repo/file?path=${encodeURIComponent(selectedPath)}`).then(f => { setFile(f); setDraftText(f.content || ''); setFileError('') }).catch(() => {})
        }}>
          <Icon name="refresh" size={13} />{overviewLoading ? '读取中…' : '刷新仓库'}
        </button>
        <button type="button" className="jhub-btn" disabled={!ov?.available} onClick={() => runAction('打开简历目录', () => apiFetch('/repo/open-folder', { method: 'POST', body: { path: '' } }))}>
          <Icon name="folderOpen" size={13} />打开本地目录
        </button>
      </div>

      {repoError && <div className="jhub-banner jhub-banner-err" style={{ margin: '8px 16px 0' }}><span className="jhub-bannerText">{repoError}</span></div>}
      {ov && !ov.available && (
        <div className="jhub-banner jhub-banner-err" style={{ margin: '8px 16px 0' }}>
          <span className="jhub-bannerText">简历目录不可用：{ov.resumeDir}（可在主行 config.resumeRepoRoot 调整路径）</span>
        </div>
      )}
      {ov?.gitStatusError && <div className="jhub-muted" style={{ padding: '4px 18px' }}>提示：Git 状态未读取到（{ov.gitStatusError}），文件浏览与编辑不受影响。</div>}

      <div className="jhub-repoGrid" style={{ flex: 1 }} data-selected={mobileSelected ? 'true' : 'false'}>
        <div className="jhub-treePane">
          <div className="jhub-search" style={{ paddingTop: 10 }}>
            <input className="jhub-input" style={{ width: '100%' }} placeholder="搜索文件名 / 目录…" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          <div className="jhub-treeBody">
            {treeGroups.map(g => {
              const isCollapsedGroup = Boolean(collapsed[`g:${g.key}`])
              return (
                <div key={g.key} style={{ marginBottom: 4 }}>
                  <button type="button" className="jhub-sectionHeader" onClick={() => setCollapsed(c => ({ ...c, [`g:${g.key}`]: !c[`g:${g.key}`] }))}>
                    <Icon name="chevron" size={12} className={`jhub-chevron ${isCollapsedGroup ? 'jhub-chevron-closed' : ''}`} />
                    <span className="jhub-sectionTitle">{g.title}</span>
                    <span className="jhub-sectionCount">{g.count}</span>
                    {g.dirtyCount > 0 && <Badge tone="warn">{g.dirtyCount} 变更</Badge>}
                  </button>
                  {!isCollapsedGroup && g.dirs.map(d => {
                    const rootDirOfGroup = d.dir === `handwritten` || d.dir === `previews` || d.dir === `agent/drafts` || d.dir === `agent/findings` || d.dir === `assets` || d.dir === `platforms`
                    const folderKey = d.dir
                    const isCol = Boolean(collapsed[folderKey])
                    const dirLabel = rootDirOfGroup ? `${d.dir}/` : `${d.dir.slice(d.dir.indexOf('/') + 1)}/`
                    return (
                      <div key={folderKey} style={{ marginBottom: 2 }}>
                        <button type="button" className="jhub-treeRow" style={{ color: 'var(--dsw-alias-label-secondary)' }} onClick={() => setCollapsed(c => ({ ...c, [folderKey]: !c[folderKey] }))}>
                          <Icon name="chevron" size={11} className={`jhub-chevron ${isCol ? 'jhub-chevron-closed' : ''}`} />
                          <Icon name={isCol ? 'folder' : 'folderOpen'} size={14} />
                          <span className="jhub-treeName" title={d.dir}>{dirLabel}</span>
                          <span className="jhub-sectionCount">{d.files.length}</span>
                        </button>
                        {!isCol && d.files.map(f => (
                          <button key={f.path} type="button" className="jhub-treeRow" style={{ paddingLeft: 26 }} aria-current={selectedPath === f.path ? 'true' : 'false'}
                            title={`${f.path} · ${f.size > 1024 ? `${(f.size / 1024).toFixed(1)} KB` : `${f.size} B`}`}
                          onClick={() => openFile(f.path)}>
                            <Icon name={f.ext === '.pdf' ? 'pdf' : f.group === 'assets' ? 'image' : f.templateExport ? 'resume' : 'file'} size={13} className="jhub-muted" />
                            <span className="jhub-treeName">{f.name}</span>
                            <GitBadge status={f.gitStatus} />
                          </button>
                        ))}
                      </div>
                    )
                  })}
                </div>
              )
            })}

            {(ov?.changes || []).filter(c => !c.exists && (!query.trim() || c.path.toLowerCase().includes(query.toLowerCase()))).length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div className="jhub-sectionHeader" style={{ cursor: 'default' }}>
                  <span className="jhub-sectionTitle jhub-err">未提交删除（可在 Diff 追溯）</span>
                </div>
                {(ov.changes || []).filter(c => !c.exists && (!query.trim() || c.path.toLowerCase().includes(query.toLowerCase()))).map(c => (
                  <button key={c.path} type="button" className="jhub-treeRow" style={{ paddingLeft: 14, opacity: 0.85 }} aria-current={selectedPath === c.path ? 'true' : 'false'}
                    onClick={() => { if (!confirmDiscard()) return; setEditMode(false); setSelectedPath(c.path); setMobileSelected(true); setFile(null); setFileError('该文件已在工作区删除，下方展示 Git 删除前 Diff'); setViewTab('diff') }}>
                    <Icon name="file" size={13} className="jhub-muted" />
                    <span className="jhub-treeName" style={{ textDecoration: 'line-through' }}>{c.path.split('/').pop()}</span>
                    <GitBadge status="D" />
                  </button>
                ))}
              </div>
            )}

            {ov && !ov.files?.length && <div className="jhub-muted" style={{ padding: 12 }}>未找到可展示的简历文件</div>}
          </div>
        </div>

        <div className="jhub-detail">
          {!selectedPath && !fileLoading && (
            <div className="jhub-placeholder"><div><p style={{ fontWeight: 600 }}>选择左侧简历文件查看</p><p className="jhub-muted">支持 Markdown 排版预览、源码、Git Diff、PDF 内嵌预览；候选草稿可直接在线编辑。</p></div></div>
          )}
          {selectedPath && (
            <>
              <div className="jhub-detailHead" style={{ paddingTop: 10 }}>
                <div className="jhub-row" style={{ flexWrap: 'nowrap' }}>
                  <button type="button" className="jhub-btn jhub-iconbtn jhub-mobileOnly" title="返回目录" onClick={() => setMobileSelected(false)}><Icon name="back" size={16} /></button>
                  <div className="jhub-breadcrumb" style={{ flex: 1, overflow: 'hidden' }}>
                    <span>resume</span><span>/</span>
                    {selectedPath.split('/').map((seg, i, arr) => (
                      <React.Fragment key={i}>{i > 0 && <span>/</span>}<span style={i === arr.length - 1 ? { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 } : {}}>{seg}</span></React.Fragment>
                    ))}
                  </div>
                  {file && <Badge tone={file.editable ? 'ok' : ''}>{file.editable ? '可编辑草稿' : (file.groupLabel || '只读')}</Badge>}
                  {selectedFileMeta?.gitStatus && <GitBadge status={selectedFileMeta.gitStatus} />}
                  {file?.mtime && <span className="jhub-tertiary">修改于 {fmtTime(file.mtime)}</span>}
                </div>
                <div className="jhub-row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
                  <div className="jhub-tabs" style={{ borderBottom: 0, flex: 1 }}>
                    {file?.kind === 'text' ? (
                      <>
                        <button type="button" className="jhub-tab" data-active={viewTab === 'preview' && !editMode} onClick={() => switchTab('preview')}>预览</button>
                        <button type="button" className="jhub-tab" data-active={viewTab === 'source' && !editMode} onClick={() => switchTab('source')}>源码</button>
                        <button type="button" className="jhub-tab" data-active={viewTab === 'diff' || editMode} onClick={() => switchTab('diff')}>{editMode ? '编辑中' : '变更 Diff'}</button>
                      </>
                    ) : <span className="jhub-muted" style={{ padding: '6px 0' }}>{file?.kind === 'pdf' ? 'PDF 预览' : file?.kind === 'image' ? '图片预览' : '文件预览'}</span>}
                  </div>
                  <div className="jhub-row" style={{ paddingBottom: 6 }}>
                    {editMode ? (
                      <>
                        {isDirty && <Badge tone="warn">未保存</Badge>}
                        <button type="button" className="jhub-btn" onClick={() => { setDraftText(file.content || ''); setEditMode(false) }}>放弃修改</button>
                        <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy || !isDirty} onClick={saveDraft}>保存草稿</button>
                      </>
                    ) : (
                      <>
                        {file?.kind === 'text' && <button type="button" className="jhub-btn jhub-btn-ghost" onClick={() => copyText(draftText)}><Icon name="copy" size={13} />复制全文</button>}
                        {file?.editable && <button type="button" className="jhub-btn" onClick={() => { setDraftText(file.content || ''); setEditMode(true); setViewTab('preview') }}><Icon name="edit" size={13} />编辑草稿</button>}
                        {file?.templateExport && (
                          <button type="button" className="jhub-btn jhub-btn-primary" disabled={!!busy} onClick={() => runAction('载入平台模板', async () => {
                            const r = await apiFetch('/templates/import-repo', { method: 'POST', body: { path: file.path } })
                            openResumeTemplate?.(r.template.platform)
                            return { notice: `已将仓库中的模板载入到「简历与模板」：${r.template.platform}（variant=${r.template.variant}）` }
                          })}><Icon name="resume" size={13} />载入到模板编辑器</button>
                        )}
                        {file?.kind === 'pdf' && (
                          <button type="button" className="jhub-btn" disabled={!!busy} onClick={() => runAction('绑定简历附件', () => apiFetch('/resume/profile', { method: 'POST', body: { resumeProfile: { ...(data.resumeProfile || {}), attachmentPath: joinRepoAbs(ov.resumeDir, file.path) } } }).then(() => '已把该 PDF 设为简历画像附件'))}>设为简历附件</button>
                        )}
                        <button type="button" className="jhub-btn jhub-btn-ghost" disabled={!!busy} onClick={() => runAction('打开所在目录', () => apiFetch('/repo/open-folder', { method: 'POST', body: { path: file?.path || selectedPath } }))}>所在文件夹</button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="jhub-detailBody" style={file?.kind === 'pdf' || viewTab === 'diff' ? { padding: editMode ? 18 : 0 } : {}}>
                {fileLoading && <div className="jhub-muted" style={{ padding: 16 }}>读取文件中…</div>}
                {!fileLoading && fileError && (
                  <div style={{ padding: 16 }}>
                    <div className="jhub-banner jhub-banner-err" style={{ margin: 0 }}><span className="jhub-bannerText">{fileError}</span></div>
                    {viewTab === 'diff' && <div style={{ marginTop: 12 }}><DiffView diff={diff.diff} emptyNote={diff.note || '正在读取删除前 Diff…'} /></div>}
                  </div>
                )}
                {!fileLoading && !fileError && file && (
                  <>
                    {file.kind === 'pdf' && (
                      <div>
                        <div style={{ padding: '10px 18px', display: 'flex', gap: 10, flexWrap: 'wrap', borderBottom: '.5px solid var(--dsw-alias-border-l1)' }}>
                          <span className="jhub-muted">单页简历 PDF · {(file.size / 1024).toFixed(1)} KB · 对应整版定稿可直接在上方「设为简历附件」</span>
                          <a className="jhub-link" style={{ fontSize: 12 }} href={file.url} target="_blank" rel="noopener noreferrer">在新标签页打开 PDF ↗</a>
                        </div>
                        <iframe className="jhub-pdfFrame" src={file.url} title={file.name} />
                      </div>
                    )}
                    {file.kind === 'image' && <div style={{ padding: 20 }}><img className="jhub-img" src={file.url} alt={file.name} /></div>}
                    {file.kind === 'text' && (
                      <>
                        {file.truncated && <div className="jhub-banner jhub-banner-err"><span className="jhub-bannerText">文件较大，预览已截断前 30 万字符；编辑保存前请先使用本地编辑器处理大文件。</span></div>}
                        {editMode ? (
                          <textarea className="jhub-ta jhub-mono" style={{ minHeight: '62vh', fontSize: 12.5, lineHeight: 20, borderRadius: 8 }} value={draftText} onChange={e => setDraftText(e.target.value)} spellCheck={false} />
                        ) : viewTab === 'source' ? (
                          <pre className="jhub-pre jhub-mono jhub-mdPre" style={{ margin: 16 }}>{file.content}</pre>
                        ) : viewTab === 'diff' ? (
                          <div style={{ borderBottom: '.5px solid var(--dsw-alias-border-l1)' }}>
                            {selectedFileMeta?.gitStatus || diff.diff ? <DiffView diff={diff.diff} emptyNote={diff.note} /> : <div className="jhub-muted" style={{ padding: 16 }}>该文件当前无未提交 Git 变更（版本库干净）。</div>}
                          </div>
                        ) : (
                          <div className="jhub-detailInner">
                            {selectedPath.endsWith('.json') ? <pre className="jhub-mdPre">{file.content}</pre> : <MarkdownView text={file.content} />}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {ov?.commits?.length > 0 && (
        <div style={{ flex: 'none', borderTop: '.5px solid var(--dsw-alias-border-l1)', padding: '6px 18px', background: 'var(--dsw-alias-bg-layer-1)', maxHeight: 120, overflowY: 'auto' }}>
          <div className="jhub-row" style={{ gap: 16 }}>
            <span className="jhub-muted" style={{ fontWeight: 600 }}>近期简历提交</span>
            {ov.commits.slice(0, 4).map(c => (
              <span key={c.hash} className="jhub-muted" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 340 }} title={`${c.hash} ${c.subject}`}>
                <span className="jhub-mono jhub-ok">{c.hash}</span> {c.subject}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
