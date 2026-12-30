// Safe local repository browser + platform draft writer for the user's resume repo.
// - Truth source resume/handwritten/ and internal zones (data/, dotfiles, YINYANG-INTERNAL.md) are strictly read-only/excluded.
// - Only agent/drafts/ and platforms/ (.md/.json) can be written, with sha256 optimistic concurrency and atomic rename.
// - Git is invoked via fixed argv arrays (never shell strings); plugin never commits or pushes.

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { parseProfileFacts, parseResumeDocument } from './resume-parse.js'
import { isPlatformTemplateMarkdown } from './platform-templates.js'

export const DEFAULT_RESUME_ROOT = join(homedir(), 'dev', 'juice094', 'resume')

const TEXT_EXTS = new Set(['.md', '.markdown', '.json', '.txt'])
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const ALLOWED_EXTS = new Set([...TEXT_EXTS, '.pdf', ...IMAGE_EXTS])
const BLOCKED_SEGMENTS = new Set(['data', 'node_modules', '__pycache__', 'output'])
const GROUP_ORDER = { truth: 0, pdf: 1, drafts: 2, findings: 3, platforms: 4, assets: 5, docs: 6 }

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function groupOfRel(rel) {
  if (rel.startsWith('handwritten/')) return 'truth'
  if (rel.startsWith('previews/')) return 'pdf'
  if (rel.startsWith('agent/drafts/')) return 'drafts'
  if (rel.startsWith('agent/findings/')) return 'findings'
  if (rel.startsWith('platforms/')) return 'platforms'
  if (rel.startsWith('assets/') || rel.includes('/assets/')) return 'assets'
  return 'docs'
}

function groupLabel(group) {
  return ({
    truth: '定稿真源 · 只读',
    pdf: '已导出 PDF',
    drafts: '候选草稿 · 可编辑',
    findings: '素材发现 · 只读',
    platforms: '平台模板',
    assets: '素材附件',
    docs: '说明文档',
  })[group] || group
}

export function createResumeRepo({ resumeRoot = DEFAULT_RESUME_ROOT, gitRunner = null } = {}) {
  const requested = resolve(String(resumeRoot || DEFAULT_RESUME_ROOT))
  const resumeDir = existsSync(join(requested, 'handwritten'))
    ? requested
    : (existsSync(join(requested, 'resume', 'handwritten')) ? join(requested, 'resume') : requested)
  const gitCwd = dirname(resumeDir)
  const gitRelPrefix = relative(gitCwd, resumeDir).split(sep).join('/') || basename(resumeDir)
  const resumeReal = (() => { try { return realpathSync(resumeDir).toLowerCase() } catch { return resolve(resumeDir).toLowerCase() } })()

  function runGit(args) {
    if (gitRunner) return String(gitRunner(args) ?? '')
    return execFileSync('git', args, {
      cwd: gitCwd,
      encoding: 'utf8',
      timeout: 6000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }

  function safeRel(relPath, { allowEmpty = false } = {}) {
    const raw = String(relPath ?? '').replace(/\\/g, '/').trim()
    if (!raw || raw === '.') {
      if (allowEmpty) return { rel: '', full: resumeDir, parts: [] }
      throw Object.assign(new Error('文件路径不能为空'), { status: 400, code: 'empty_path' })
    }
    if (raw.includes('\0') || /^[A-Za-z]:/.test(raw) || raw.startsWith('/')) {
      throw Object.assign(new Error('只允许仓库相对路径，禁止盘符或绝对路径'), { status: 403, code: 'bad_path' })
    }
    const rawParts = raw.split('/').filter(Boolean)
    for (const part of rawParts) {
      if (part === '..' || part === '.' || part.startsWith('.') || BLOCKED_SEGMENTS.has(part) || part.toLowerCase() === 'yinyang-internal.md') {
        throw Object.assign(new Error(`路径包含受保护或非法片段：${part}`), { status: 403, code: 'blocked_segment' })
      }
    }
    if (!allowEmpty && !rawParts.length) throw Object.assign(new Error('非法路径'), { status: 400, code: 'bad_path' })
    const rel = rawParts.join('/')
    const full = resolve(resumeDir, ...rawParts)
    const cmpFull = full.toLowerCase()
    const cmpRoot = resolve(resumeDir).toLowerCase()
    if (cmpFull !== cmpRoot && !cmpFull.startsWith(cmpRoot + sep.toLowerCase())) {
      throw Object.assign(new Error('路径越界，已拒绝'), { status: 403, code: 'path_escape' })
    }
    // Reject symlinks/junctions at every existing path segment so links cannot escape the resume root.
    let cur = resumeDir
    for (const part of rawParts) {
      cur = join(cur, part)
      if (existsSync(cur)) {
        const st = lstatSync(cur)
        if (st.isSymbolicLink()) {
          throw Object.assign(new Error('不允许跟随符号链接/联接点路径'), { status: 403, code: 'symlink_blocked' })
        }
        try {
          const rp = realpathSync(cur).toLowerCase()
          if (rp !== resumeReal && !rp.startsWith(resumeReal + sep.toLowerCase())) {
            throw Object.assign(new Error('真实路径越出简历目录'), { status: 403, code: 'realpath_escape' })
          }
        } catch (e) {
          if (e && e.status) throw e
        }
      }
    }
    return { rel, full, parts: rawParts }
  }

  function decorateMeta(rel, st) {
    const ext = extname(rel).toLowerCase()
    const group = groupOfRel(rel)
    const editable = (group === 'drafts' || group === 'platforms') && (ext === '.md' || ext === '.json')
    return {
      path: rel,
      name: basename(rel),
      ext,
      group,
      groupLabel: groupLabel(group),
      size: st ? st.size : 0,
      mtime: st ? st.mtimeMs : 0,
      editable,
      readOnly: !editable,
    }
  }

  function getStatusInfo() {
    try {
      const out = runGit(['status', '--porcelain=v1', '--untracked-files=all', '--', gitRelPrefix])
      const map = new Map()
      for (const line of out.split(/\r?\n/)) {
        if (!line || line.length < 4) continue
        const xy = line.slice(0, 2)
        let p = line.slice(3).trim().replace(/^"|"$/g, '')
        if (p.includes(' -> ')) p = p.split(' -> ').pop().replace(/^"|"$/g, '')
        const normP = p.replace(/\\/g, '/')
        const prefix = gitRelPrefix ? `${gitRelPrefix}/` : ''
        if (prefix && !normP.toLowerCase().startsWith(prefix.toLowerCase())) continue
        const rel = prefix ? normP.slice(prefix.length) : normP
        if (!rel) continue
        let status = 'M'
        if (xy === '??') status = '??'
        else if (xy.includes('D')) status = 'D'
        else if (xy.includes('R')) status = 'R'
        else if (xy.includes('A')) status = 'A'
        map.set(rel, { path: rel, status, exists: existsSync(join(resumeDir, ...rel.split('/'))) })
      }
      return { map, error: '' }
    } catch (e) {
      return { map: new Map(), error: String(e?.message || e).slice(0, 120) }
    }
  }

  function listFilesSafe() {
    const out = []
    const walk = (absDir, relBase, depth) => {
      if (depth > 5 || out.length >= 600 || !existsSync(absDir)) return
      let entries = []
      try { entries = readdirSync(absDir, { withFileTypes: true }) } catch { return }
      for (const ent of entries) {
        const name = ent.name
        if (name.startsWith('.') || BLOCKED_SEGMENTS.has(name) || name.toLowerCase() === 'yinyang-internal.md') continue
        if (ent.isSymbolicLink()) continue
        const rel = relBase ? `${relBase}/${name}` : name
        const full = join(absDir, name)
        if (ent.isDirectory()) {
          walk(full, rel, depth + 1)
        } else if (ent.isFile()) {
          const ext = extname(name).toLowerCase()
          if (!ALLOWED_EXTS.has(ext)) continue
          let st = null
          try { st = statSync(full) } catch { continue }
          out.push(decorateMeta(rel, st))
        }
      }
    }
    walk(resumeDir, '', 0)
    out.sort((a, b) => (GROUP_ORDER[a.group] ?? 9) - (GROUP_ORDER[b.group] ?? 9) || a.path.localeCompare(b.path))
    return out
  }

  function getOverview() {
    const available = existsSync(join(resumeDir, 'handwritten'))
    const { map: statusMap, error: gitStatusError } = getStatusInfo()
    const files = listFilesSafe().map(f => ({ ...f, gitStatus: statusMap.get(f.path)?.status || '' }))
    const changes = [...statusMap.values()].sort((a, b) => a.path.localeCompare(b.path))
    let branch = ''
    let head = ''
    let gitTop = gitCwd
    let remoteUrl = ''
    try { branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim() } catch {}
    try { head = runGit(['rev-parse', '--short', 'HEAD']).trim() } catch {}
    try { gitTop = runGit(['rev-parse', '--show-toplevel']).trim() || gitCwd } catch {}
    try {
      const rawRemote = runGit(['config', '--get', 'remote.origin.url']).trim()
      if (rawRemote.startsWith('https://')) {
        const u = new URL(rawRemote)
        u.username = ''; u.password = ''
        remoteUrl = u.toString().replace(/\.git$/, '')
      } else if (rawRemote.startsWith('git@')) {
        const ssh = rawRemote.replace(/^git@[^:]+:/, '').replace(/\.git$/, '')
        remoteUrl = `https://github.com/${ssh}`
      }
    } catch {}
    let commits = []
    try {
      const out = runGit(['log', '-n', '12', '--date=format:%Y-%m-%d %H:%M', '--format=%h%x1f%ad%x1f%an%x1f%s', '--', gitRelPrefix])
      commits = out.split(/\r?\n/).filter(Boolean).map(line => {
        const [hash = '', date = '', author = '', ...rest] = line.split('\x1f')
        return { hash, date, author, subject: rest.join('\x1f').slice(0, 160) }
      })
    } catch {}
    return {
      available,
      resumeDir,
      gitRoot: gitTop,
      repoName: `${basename(gitTop) || 'juice094'}/resume`,
      branch,
      head,
      remoteUrl,
      files,
      changes,
      dirtyCount: changes.length,
      gitStatusError,
      commits,
      groups: GROUP_ORDER,
      groupLabels: Object.fromEntries(Object.keys(GROUP_ORDER).map(k => [k, groupLabel(k)])),
    }
  }

  function getFileDiff(relPath) {
    const { rel } = safeRel(relPath, { allowEmpty: false })
    const ext = extname(rel).toLowerCase()
    if (!TEXT_EXTS.has(ext)) return { path: rel, diff: '', note: '二进制文件不支持文本 Diff' }
    try {
      const raw = runGit(['diff', '--no-color', '--', `${gitRelPrefix}/${rel}`])
      const diff = raw.length > 80000 ? `${raw.slice(0, 80000)}\n...（Diff 过长已截断）` : raw
      return { path: rel, diff, truncated: raw.length > 80000, note: diff ? '' : '当前文件无未提交 Diff（新文件或未改动）' }
    } catch (e) {
      return { path: rel, diff: '', note: `读取 Diff 失败：${String(e?.message || e).slice(0, 120)}` }
    }
  }

  function readFile(relPath, { includeDiff = false } = {}) {
    const { rel, full } = safeRel(relPath)
    const st = statSync(full)
    if (!st.isFile()) throw Object.assign(new Error('目标不是普通文件'), { status: 400, code: 'not_file' })
    const meta = decorateMeta(rel, st)
    if (meta.ext === '.pdf' || IMAGE_EXTS.has(meta.ext)) {
      return {
        ...meta,
        kind: meta.ext === '.pdf' ? 'pdf' : 'image',
        url: `/api/dsh-job-hub/repo/file-raw?path=${encodeURIComponent(rel)}`,
      }
    }
    if (!TEXT_EXTS.has(meta.ext)) throw Object.assign(new Error('不支持的文件类型'), { status: 400, code: 'bad_ext' })
    const buf = readFileSync(full)
    if (buf.length > 2 * 1024 * 1024) throw Object.assign(new Error('文本文件超过 2MB 上限'), { status: 413, code: 'file_too_large' })
    let content = buf.toString('utf8')
    const truncated = content.length > 300000
    if (truncated) content = content.slice(0, 300000)
    return {
      ...meta,
      kind: 'text',
      content,
      sha256: sha256Hex(buf),
      truncated,
      templateExport: isPlatformTemplateMarkdown(content),
      ...(includeDiff ? { diff: getFileDiff(rel).diff, diffNote: getFileDiff(rel).note } : {}),
    }
  }

  function readBinary(relPath) {
    const { rel, full } = safeRel(relPath)
    const ext = extname(rel).toLowerCase()
    const mimeMap = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
    if (!mimeMap[ext]) throw Object.assign(new Error('仅支持预览 PDF 或常见图片文件'), { status: 400, code: 'bad_mime' })
    const st = statSync(full)
    if (!st.isFile() || st.size <= 0 || st.size > 20 * 1024 * 1024) {
      throw Object.assign(new Error('文件不存在或超过 20MB 预览上限'), { status: 400, code: 'bad_size' })
    }
    return { buffer: readFileSync(full), mime: mimeMap[ext], fileName: basename(full), size: st.size }
  }

  function saveFile({ path, content, expectedSha256 = '', overwrite = false } = {}) {
    const { rel, full } = safeRel(path, { allowEmpty: false })
    const group = groupOfRel(rel)
    const ext = extname(rel).toLowerCase()
    if (!((group === 'drafts' || group === 'platforms') && (ext === '.md' || ext === '.json'))) {
      throw Object.assign(new Error('为保护定稿与公开仓口径，仅允许写入 agent/drafts/ 或 platforms/ 下的 .md / .json 文件'), { status: 403, code: 'read_only_zone' })
    }
    if (typeof content !== 'string') throw Object.assign(new Error('content 必须是字符串'), { status: 400, code: 'bad_content' })
    const buf = Buffer.from(content, 'utf8')
    if (buf.length > 300 * 1024) throw Object.assign(new Error('草稿大小超过 300KB 上限'), { status: 413, code: 'content_too_large' })
    if (existsSync(full)) {
      const curBuf = readFileSync(full)
      if (expectedSha256 && sha256Hex(curBuf) !== expectedSha256) {
        throw Object.assign(new Error('文件已被外部修改（哈希不一致），请刷新后合并再保存'), { status: 409, code: 'sha_conflict' })
      }
      if (!expectedSha256 && !overwrite) {
        throw Object.assign(new Error('文件已存在；请携带 expectedSha256 或在界面确认覆盖'), { status: 409, code: 'exists_conflict' })
      }
    }
    mkdirSync(dirname(full), { recursive: true })
    const tmp = join(dirname(full), `${basename(full)}.jhub-tmp-${process.pid}`)
    writeFileSync(tmp, buf)
    try {
      renameSync(tmp, full)
    } catch (e) {
      try { writeFileSync(full, buf) } catch (e2) {
        try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
        throw e2
      }
      try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
    }
    const st = statSync(full)
    return { ok: true, path: rel, sha256: sha256Hex(buf), mtime: st.mtimeMs, size: st.size, group, editable: true }
  }

  function getVariants() {
    const variants = {}
    const profileFacts = {}
    try {
      const pRel = 'handwritten/profile.md'
      if (existsSync(join(resumeDir, 'handwritten', 'profile.md'))) {
        Object.assign(profileFacts, parseProfileFacts(readFile(pRel).content))
      }
    } catch {}
    const hwDir = join(resumeDir, 'handwritten')
    let names = []
    try { names = readdirSync(hwDir).filter(n => /^resume-.*\.md$/i.test(n) && !n.startsWith('.')) } catch {}
    const candidates = []
    for (const name of names) {
      try {
        const rel = `handwritten/${name}`
        const meta = readFile(rel)
        const base = name.replace(/\.md$/i, '')
        const variantKey = /java/i.test(base) || /Java/.test(meta.title) ? 'java' : (/agent/i.test(base) || /Agent/i.test(meta.title) ? 'agent' : '')
        if (!variantKey) continue
        const vNum = Number((base.match(/v(\d+)/i) || [])[1] || 0)
        const parsed = parseResumeDocument(meta.content, { variant: variantKey })
        const pdfRelPath = `previews/${base}.pdf`
        const pdfAbsPath = join(resumeDir, 'previews', `${base}.pdf`)
        const pdfExists = existsSync(pdfAbsPath)
        candidates.push({
          key: variantKey,
          vNum,
          mtime: meta.mtime,
          relPath: rel,
          pdfRelPath,
          pdfPath: pdfExists ? pdfAbsPath : '',
          pdfExists,
          ...parsed,
        })
      } catch {}
    }
    for (const key of ['agent', 'java']) {
      const best = candidates.filter(c => c.key === key).sort((a, b) => (b.vNum - a.vNum) || (b.mtime - a.mtime))[0]
      if (best) variants[key] = best
    }
    return {
      available: existsSync(join(resumeDir, 'handwritten')),
      defaultVariant: variants.agent ? 'agent' : 'java',
      variants,
      profileFacts,
      scannedAt: Date.now(),
    }
  }

  function openFolder(relPath = '') {
    const { rel, full } = safeRel(relPath || '', { allowEmpty: true })
    let target = full
    if (!existsSync(target)) target = resumeDir
    const st = statSync(target)
    const child = spawn('explorer.exe', [st.isDirectory() ? target : `/select,${target}`], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
    return { ok: true, path: rel || '.', opened: target }
  }

  return { resumeDir, getOverview, getVariants, readFile, readBinary, saveFile, getFileDiff, openFolder }
}
