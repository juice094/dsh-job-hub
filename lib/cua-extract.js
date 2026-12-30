// CUA-side wrapper invoked INSIDE cua_run_code: pass `cua` in, get back only a tiny summary.
// Raw accessibility trees NEVER cross into model context; compact jobs are written to a tmp JSON
// file which `job_import({ filePath })` then ingests on the Host side.

const PLATFORM_LABEL = { job51: '51job', boss: 'boss', zhilian: 'zhilian', liepin: 'liepin', paste: 'cua' }

export async function captureJobsViaCua(cua, options = {}) {
  const {
    appId = 'MSEdge',
    platform = 'job51',
    url = '', // Optional: navigate address bar to this URL first (job51 needs keyword typed separately if SPA ignores bare keyword)
    keyword = '',
    cityCode = '020000',
    maxCards = 30,
    skipSignatures = [], // Cross-page cursor: pass `signatures` from previous page to skip already-seen jobs before writing file
    saveTree = false, // Debug only: saves raw UIA tree to tmp dir and returns its path
    waitMs = 5000,
  } = options

  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const { pathToFileURL } = await import('node:url')

  // Dynamic import via file URL so pure parser resolves from package lib directory inside cua runtime too.
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  const { parseJobsAdaptive, filterSignatures } = await import(pathToFileURL(path.join(here, 'cua-parse.js')).href)
  const app = await cua.getApp(appId)
  const wins = await app.getWindows()
  if (!wins.length) throw new Error(`未找到应用 ${appId} 的窗口`)
  const target = url || keyword
    ? wins.find(w => /51job|前程无忧|zhipin|BOSS|zhaopin|智联|liepin|猎聘|新建标签页/i.test(w.title)) || wins[0]
    : (wins.find(w => /51job|前程无忧/i.test(w.title)) || wins[0])
  const win = await app.getWindow(target.windowId)

  // 1. Optional navigation via address bar (UIA Edit with automationId view_1017 or label 地址和搜索栏)
  if (url) {
    const t0 = await win.getAccessibilityTree({ maxElements: 300, maxDepth: 12 })
    const addrLine = t0.split('\n').find(l => l.includes('automationId="view_1017"')) || t0.split('\n').find(l => /Edit "[^"]*地址/.test(l))
    if (!addrLine) throw new Error('未找到浏览器地址栏控件')
    const addrId = addrLine.match(/\[([^\]]+)\]/)[1]
    await win.setValue(addrId, url)
    await new Promise(r => setTimeout(r, 400))
    await win.pressKey('Enter')
    await new Promise(r => setTimeout(r, Math.max(1500, waitMs)))
  }

  // 2. Optional 51job-style keyword input + search (SPA ignores bare ?keyword= in URL)
  if (keyword && platform === 'job51') {
    const t1 = await win.getAccessibilityTree({ maxElements: 500, maxDepth: 25 })
    const kwLine = t1.split('\n').find(l => l.includes('automationId="keywordInput"'))
    if (kwLine) {
      const kwId = kwLine.match(/\[([^\]]+)\]/)[1]
      await win.setValue(kwId, keyword)
      await new Promise(r => setTimeout(r, 600))
      // Find visible 搜索 text/button group with Invoke pattern
      const t2 = await win.getAccessibilityTree({ maxElements: 500, maxDepth: 25 })
      const searchLine = t2.split('\n').find(l => /Button[^"]*"搜索"|Group patterns=\["Invoke"[^\n]*$/i.test(l) && /搜索/.test(l))
        || t2.split('\n').find(l => /"搜索"/.test(l))
      if (searchLine) {
        const sid = searchLine.match(/\[([^\]]+)\]/)[1]
        await win.invoke(sid)
      } else {
        await win.pressKey('Enter')
      }
      await new Promise(r => setTimeout(r, Math.max(2000, waitMs)))
    }
  }

  // 3. Bounded UIA tree read (default 1200 elements cap — never unbounded DOM loops), adaptive strategy
  const tree = await win.getAccessibilityTree({ maxElements: 1200, maxDepth: 28 })
  const platLabel = PLATFORM_LABEL[platform] || platform
  const parsed = parseJobsAdaptive(tree, { platform: platLabel, maxCards: 200 })
  const filtered = filterSignatures(parsed.jobs, skipSignatures, platLabel)
  const jobs = filtered.jobs.slice(0, maxCards)

  const outDir = path.join(os.homedir(), '.dsh', 'tmp')
  await fs.mkdir(outDir, { recursive: true })
  const stamp = Date.now()
  const filePath = path.join(outDir, `job-hub-cua-${platform}-${stamp}.json`)
  await fs.writeFile(filePath, JSON.stringify(jobs), 'utf8')
  let treePath = ''
  if (saveTree) {
    treePath = path.join(outDir, `job-hub-cua-tree-${stamp}.txt`)
    await fs.writeFile(treePath, tree, 'utf8')
  }
  const shot = await win.getScreenshot().catch(() => null)

  // Return ONLY a compact summary (~1KB max) to the model context.
  return {
    count: jobs.length,
    strategy: parsed.strategy,
    skippedSeen: filtered.skippedSeen,
    skippedInPage: parsed.duplicatesDropped ?? 0,
    signatures: jobs.map(j => `${platLabel.toLowerCase()}|${String(j.company || '').replace(/\s+/g, '').toLowerCase()}|${String(j.title || '').replace(/\s+/g, '').toLowerCase()}|${String(j.city || '').replace(/\s+/g, '').toLowerCase()}`).slice(0, maxCards),
    filePath,
    ...(treePath ? { treePath } : {}),
    screenshotPath: shot?.path || '',
    pageTitle: target.title,
    sample: jobs.slice(0, 2).map(j => `${j.title} | ${j.company} | ${j.city} | ${j.salary}`),
  }
}
