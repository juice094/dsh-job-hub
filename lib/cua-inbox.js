// CUA read-only account-status & recruiter message-list capture for Boss / 51job / Zhilian / Liepin.
// Pure parsers have ZERO imports so they run identically in node:test and inside cua_run_code.
// Safety boundaries:
// - Never reads cookies/passwords, never triggers login/CAPTCHA, never clicks chat/send/apply buttons.
// - Checks cua.listApps() before getApp() so a stopped browser is NEVER implicitly launched.
// - Navigates only official whitelisted platform domains via browser address bar (or invokes an exact top-nav "消息" link).
// - Stops a platform immediately on risk/CAPTCHA or logged-out walls; writes compact JSON sync package to ~/.dsh/tmp.

export const INBOX_PLATFORM_DEFS = {
  boss: {
    key: 'boss',
    label: 'Boss直聘',
    domain: 'zhipin.com',
    titleRe: /BOSS|zhipin|直聘/i,
    homeUrl: 'https://www.zhipin.com/web/geek/jobs',
    chatUrl: 'https://www.zhipin.com/web/geek/chat',
    navLabels: ['消息', '消息中心', '沟通'],
  },
  job51: {
    key: 'job51',
    label: '前程无忧 51job',
    domain: '51job.com',
    titleRe: /前程无忧|51job/i,
    homeUrl: 'https://we.51job.com/pc/search',
    chatUrl: 'https://we.51job.com/pc/search',
    navLabels: ['消息', '消息中心', '我的消息', '沟通'],
  },
  zhilian: {
    key: 'zhilian',
    label: '智联招聘',
    domain: 'zhaopin.com',
    titleRe: /智联|zhaopin/i,
    homeUrl: 'https://www.zhaopin.com/',
    chatUrl: 'https://www.zhaopin.com/',
    navLabels: ['消息', '消息中心', '我的消息'],
  },
  liepin: {
    key: 'liepin',
    label: '猎聘',
    domain: 'liepin.com',
    titleRe: /猎聘|liepin/i,
    homeUrl: 'https://www.liepin.com/',
    chatUrl: 'https://www.liepin.com/',
    navLabels: ['消息', '沟通', '消息中心'],
  },
}

const RISK_RE = /(安全验证|滑块验证|拖动滑块|请完成验证|验证您的身份|访问异常|操作过于频繁|风险验证|滑动验证)/
const LOGGED_OUT_RE = /(登录\s*\/\s*注册|扫码登录|密码登录|短信登录|登录后查看|请先登录|立即登录|登录查看完整|未登录)/
const LOGGED_IN_RE = /(个人中心|我的简历|退出登录|账号设置|我的沟通过|已投递|求职管理|我的求职|简历中心|优势亮点|简历目录)/
const TIME_TOKEN_RE = /^(刚刚|现在|今天(?:\s*\d{1,2}:\d{2})?|昨天(?:\s*\d{1,2}:\d{2})?|上午\s*\d{1,2}:\d{2}|下午\s*\d{1,2}:\d{2}|\d{1,2}:\d{2}|\d{1,2}[-/]\d{1,2}|\d{1,2}月\d{1,2}日|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|星期[一二三四五六日天]|\d{1,2}月\d{1,2}号)$/
const REL_TIME_RE = /^\d+\s*(分钟|小时)前$/
const STATUS_TOKEN_RE = /^(在线|离线|已读|未读|送达|刚刚活跃|今日活跃|回复率高|HR|猎头|招聘者|已认证|VIP)$/
const NAV_NOISE_RE = /(筛选|清空筛选|职位类型|期望城市|添加职位|企业招聘|我要招人|搜索职位|附近职位|薪资范围|学历要求|经验要求)/
const ACTION_TOKEN_RE = /^(立即沟通|去聊聊|聊一聊|打招呼|继续沟通|发简历|立即投递|投递简历|查看详情|发送|换微信|交换电话|求简历)$/

export function maskPhoneNumbers(text) {
  return String(text ?? '').replace(/(1[3-9]\d)\d{4}(\d{4})/g, '$1****$2')
}

function stripPua(text) {
  return maskPhoneNumbers(String(text ?? '').replace(/[\uE000-\uF8FF\uFFFC]/g, '').replace(/\u00A0/g, ' ').trim())
}

export function parseInboxTime(text, nowTs = Date.now()) {
  const s = String(text || '').trim()
  if (!s) return 0
  if (s === '刚刚' || s === '现在') return nowTs
  let m = s.match(/^(\d+)\s*分钟前$/)
  if (m) return nowTs - Number(m[1]) * 60000
  m = s.match(/^(\d+)\s*小时前$/)
  if (m) return nowTs - Number(m[1]) * 3600000
  const base = new Date(nowTs)
  const parseHm = (hmStr) => {
    const hm = String(hmStr || '').match(/(\d{1,2}):(\d{2})/)
    if (!hm) return [0, 0]
    let hh = Number(hm[1])
    const mm = Number(hm[2])
    if (/下午/.test(s) && hh < 12) hh += 12
    if (hh > 23 || mm > 59) return null
    return [hh, mm]
  }
  if (s.startsWith('昨天')) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1)
    const hm = parseHm(s)
    if (hm) d.setHours(hm[0], hm[1], 0, 0)
    return d.getTime()
  }
  if (s.startsWith('今天') || TIME_TOKEN_RE.test(s) && /:\d{2}$/.test(s) && !s.includes('-') && !s.includes('/')) {
    const hm = parseHm(s)
    if (hm) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hm[0], hm[1], 0, 0)
      if (d.getTime() - nowTs > 2 * 3600000) d.setDate(d.getDate() - 1)
      return d.getTime()
    }
  }
  let dm = s.match(/^(\d{1,2})[-/](\d{1,2})$/)
  if (dm) {
    const d = new Date(base.getFullYear(), Number(dm[1]) - 1, Number(dm[2]), 12, 0, 0, 0)
    if (d.getTime() - nowTs > 3 * 86400000) d.setFullYear(d.getFullYear() - 1)
    return d.getTime()
  }
  dm = s.match(/^(\d{1,2})月(\d{1,2})日$/)
  if (dm) {
    const d = new Date(base.getFullYear(), Number(dm[1]) - 1, Number(dm[2]), 12, 0, 0, 0)
    if (d.getTime() - nowTs > 3 * 86400000) d.setFullYear(d.getFullYear() - 1)
    return d.getTime()
  }
  dm = s.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/)
  if (dm) {
    const d = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 12, 0, 0, 0)
    return d.getTime()
  }
  return 0
}

function isTimeToken(t) {
  return TIME_TOKEN_RE.test(t) || REL_TIME_RE.test(t)
}

function extractUrl(line) {
  const m = line.match(/https?:\/\/[^\s"]+/)
  return m ? m[0].replace(/["',]+$/, '') : ''
}

export function parseUiaLines(treeText) {
  const nodes = []
  const stack = []
  for (const raw of String(treeText || '').split('\n')) {
    const m = raw.match(/^(\s*)-\s+\[([^\]]+)\]\s+(\S+)(.*)$/)
    if (!m) continue
    const indent = m[1].length
    const role = m[3]
    const rest = m[4]
    const label = extractCleanLabelFromRest(rest)
    const vm = rest.match(/\s=\s"([^"]*)"/)
    const labelClean = stripPua(label)
    const value = stripPua(vm ? vm[1] : '')
    const url = extractUrl(rest)
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    const node = { id: m[2], role, label: labelClean, value, url, indent, parent: stack.length ? stack[stack.length - 1] : null, children: [] }
    if (stack.length) stack[stack.length - 1].children.push(node)
    nodes.push(node)
    stack.push(node)
  }
  return nodes
}

function extractCleanLabelFromRest(rest) {
  const s = String(rest || '')
  const re = /"([^"]*)"/g
  let m
  while ((m = re.exec(s)) !== null) {
    if (s[m.index - 1] === '=') continue
    const before = s.slice(0, m.index)
    if (before.lastIndexOf('[') > before.lastIndexOf(']')) continue
    return String(m[1]).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  }
  return ''
}

function subtreeTokens(node, max = 30) {
  const out = []
  const visit = (n) => {
    if (out.length >= max) return
    if ((n.role === 'Text' || n.role === 'Hyperlink') && n.label && n.label.length < 320) {
      out.push(n.label)
    } else if (n.role === 'Button' && n.label && (isTimeToken(n.label) || /^\d{1,3}$/.test(n.label) || /未读/.test(n.label) || STATUS_TOKEN_RE.test(n.label))) {
      out.push(n.label)
    } else if (!n.children.length && n.label && n.label.length < 200 && n.role !== 'Edit') {
      out.push(n.label)
    }
    for (const c of n.children) visit(c)
  }
  if (node.label && !node.children.length && node.role !== 'Edit') out.push(node.label)
  for (const c of node.children) visit(c)
  const clean = []
  for (const t of out) {
    const s = stripPua(t)
      if (s && !/^(ScrollItem|Invoke|SelectionItem|ExpandCollapse)$/.test(s) && clean[clean.length - 1] !== s) clean.push(s)
  }
  return clean
}

function countDescendants(node) {
  let c = 0
  const stack = [...node.children]
  while (stack.length) {
    const n = stack.pop()
    c += 1
    stack.push(...n.children)
  }
  return c
}

export function extractPageUrl(treeText) {
  const lines = String(treeText || '').split('\n')
  const addr = lines.find(l => l.includes('view_1017')) || lines.find(l => l.includes('Edit') && /地址/.test(l))
  if (addr) {
    const m = addr.match(/https?:\/\/[^\s"]+/)
    if (m) return m[0]
  }
  return ''
}

export function parseAccountFromTree(platformKey, treeText) {
  const s = String(treeText || '')
  let unreadCount = 0
  const unreadMatch = s.match(/(\d{1,4})\s*条?未读/) || s.match(/"消息[^"]*?(\d{1,4})"/)
  if (unreadMatch) unreadCount = Math.min(9999, Number(unreadMatch[1]) || 0)

  if (RISK_RE.test(s)) {
    return { platform: platformKey, status: 'risk', accountName: '', unreadCount, reason: (s.match(RISK_RE) || [])[0] || '触发平台安全验证' }
  }
  if (LOGGED_OUT_RE.test(s)) {
    return { platform: platformKey, status: 'logged_out', accountName: '', unreadCount: 0, reason: '页面出现登录入口/登录墙' }
  }
  let accountName = ''
  // Never scrape "你好，..." from message bodies (that matched an HR's greeting once). Only header profile links.
  const nodes = parseUiaLines(s)
  const navStop = /^(简历|我的简历|简历中心|消息|沟通|首页|职位|职位推荐|推荐|社区|商城|搜索|登录|注册|求职意向|个人优势|编辑|下载|预览|校园招聘)$/
  const profileLink = nodes.find(n =>
    n.role === 'Hyperlink' && n.label && n.label.length >= 2 && n.label.length <= 8 && /^[一-龥·]{2,8}$/.test(n.label) &&
    !navStop.test(n.label) && n.value && /^https?:\/\//i.test(n.value) && /recommend|myjob|personal|my\/center/i.test(n.value)
  )
  if (profileLink) accountName = profileLink.label
  if (LOGGED_IN_RE.test(s) || accountName) {
    return { platform: platformKey, status: 'online', accountName, unreadCount, reason: '' }
  }
  return { platform: platformKey, status: 'unknown', accountName: '', unreadCount, reason: '未识别到明确的登录态标识（可在页面手动打开个人中心后重试）' }
}

export function parseInboxListFromTree(platformKey, treeText, { nowTs = Date.now(), maxThreads = 50 } = {}) {
  const nodes = parseUiaLines(treeText)
  const candidates = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    const roleWeight = (n.role === 'ListItem' || n.role === 'DataItem' || n.role === 'TreeItem') ? 0 : (n.role === 'Group' || n.role === 'Hyperlink' || n.role === 'Button' ? 1 : 2)
    if (roleWeight === 2 && n.role !== 'Pane') continue
    const tokens = subtreeTokens(n, 32)
    if (tokens.length < 2 || tokens.length > 22) continue
    const joined = tokens.join(' ')
    if (NAV_NOISE_RE.test(joined)) continue
    if (joined.includes('搜索') && joined.includes('职位')) continue
    const hasTime = tokens.some(isTimeToken)
    const hasUnread = tokens.some(t => /未读/.test(t) || /^\d{1,3}$/.test(t))
    const hasPreview = tokens.some(t => t.length >= 8 && !ACTION_TOKEN_RE.test(t))
    if (!hasTime && !hasUnread && !(tokens.length >= 3 && hasPreview)) continue
    if (n.label && n.label.length > 160 && roleWeight > 0) continue
    candidates.push({ node: n, tokens, index: i, roleWeight, descCount: countDescendants(n), hasTime, hasUnread })
  }

  // Pick non-overlapping row containers: prefer ListItem semantics, then compact containers, preserving screen order.
  candidates.sort((a, b) => a.roleWeight - b.roleWeight || a.descCount - b.descCount || a.index - b.index)
  const chosen = []
  const tokenOverlap = (a, b) => {
    let c = 0
    const bb = [...b]
    for (const t of a) {
      const idx = bb.indexOf(t)
      if (idx >= 0) { c += 1; bb.splice(idx, 1) }
    }
    return c
  }
  for (const c of candidates) {
    const dup = chosen.some(o => {
      const ov = tokenOverlap(c.tokens, o.tokens)
      return ov >= Math.min(c.tokens.length, o.tokens.length) * 0.6 || (ov >= 3 && Math.min(c.tokens.length, o.tokens.length) <= 5)
    })
    if (!dup) chosen.push(c)
    if (chosen.length >= maxThreads * 2) break
  }
  chosen.sort((a, b) => a.index - b.index)

  const threads = []
  for (const c of chosen.slice(0, maxThreads)) {
    const tokens = c.tokens.filter(t => !ACTION_TOKEN_RE.test(t))
    const timeText = tokens.find(isTimeToken) || ''
    let unread = 0
    for (const t of tokens) {
      const um = t.match(/(\d{1,3})\s*条?未读/)
      if (um) { unread = Number(um[1]); break }
    }
    if (!unread && tokens.length >= 4) {
      const numTok = tokens.find(t => /^\d{1,2}$/.test(t))
      if (numTok) unread = Number(numTok)
    }
    const company = tokens.find(t => t.length <= 26 && !/[，。！？,!?]/.test(t) && /(有限责任公司|股份有限公司|有限公司|集团|公司|工作室|事务所)$/.test(t)) || ''
    const jobTitle = tokens.find(t => t !== company && t.length <= 30 && !/[，。！？,!?]/.test(t) && !isTimeToken(t) && /(工程师|开发|实习|后端|前端|算法|测试|运维|产品|数据|架构|校招|Java|Agent|AI|NLP|大模型|岗位)/i.test(t)) || ''
    const jobUrl = c.node.url || (() => {
      for (const ch of [c.node, ...c.node.children]) {
        if (ch.url) return ch.url
      }
      return ''
    })()
    const rest = tokens.filter(t =>
      t !== timeText && t !== company && t !== jobTitle && !isTimeToken(t) && !STATUS_TOKEN_RE.test(t) &&
      !/未读/.test(t) && !/^\d{1,3}$/.test(t) && !/^[-—–]+$/.test(t)
    )
    const contactName = (rest[0] || company || jobTitle || '').slice(0, 40)
    const afterContact = rest.slice(1)
    let lastMessage = ''
    if (afterContact.length) {
      lastMessage = afterContact.reduce((best, t) => (t.length > best.length && !/^(在线|已读|未读)/.test(t) ? t : best), afterContact[0])
    } else if (rest.length === 1 && rest[0].length >= 8 && !company && !jobTitle) {
      lastMessage = rest[0]
    }
    if (!contactName || contactName === lastMessage) {
      if (company && lastMessage !== company) lastMessage = lastMessage || ''
    }
    if ((!contactName && !company) || (!lastMessage && !jobTitle && !company)) continue
    if (!company && /^(消息|全部|未读|沟通|搜索)$/.test(contactName)) continue

    const externalId = (() => {
      const m = String(jobUrl || '').match(/[?&](?:jobId|encryptJobId|positionId)=([^&#]+)/)
      if (!m) return ''
      try { return decodeURIComponent(m[1]).slice(0, 120) } catch { return m[1].slice(0, 120) }
    })()
    threads.push({
      platform: platformKey,
      accountId: platformKey,
      externalId,
      contactName,
      company,
      jobTitle,
      jobUrl: jobUrl && /^https?:\/\//.test(jobUrl) ? jobUrl : '',
      lastMessage: stripPua(lastMessage).slice(0, 1000),
      lastMessageAt: timeText,
      lastMessageTs: parseInboxTime(timeText, nowTs) || (nowTs - threads.length * 60000),
      unreadCount: unread,
      sortIndex: threads.length,
    })
  }
  return threads
}

export function parseActiveChatMessagesFromTree(treeText, { maxMessages = 60 } = {}) {
  const nodes = parseUiaLines(treeText)
  const out = []
  for (const n of nodes) {
    if (n.role !== 'Text' || !n.label || n.label.length < 2 || n.label.length > 1500) continue
    const t = stripPua(n.label)
    if (isTimeToken(t) || ACTION_TOKEN_RE.test(t) || STATUS_TOKEN_RE.test(t)) continue
    if (/^(昨天|今天)\s/.test(t) && t.length < 20) continue
    let direction = 'unknown'
    if (n.parent && /我|自己/.test(n.parent.label || '')) direction = 'out'
    const prev = out[out.length - 1]
    if (prev && prev.content === t) continue
    out.push({ direction, content: t, msgTime: '' })
    if (out.length >= maxMessages) break
  }
  return out
}

function sleepMs(ms) {
  return new Promise(r => setTimeout(r, Math.max(0, ms)))
}

export function buildInboxSyncPrompt({ mode = 'inbox', platforms = ['boss', 'job51', 'zhilian', 'liepin'] } = {}) {
  const plats = JSON.stringify(platforms)
  return [
    `请加载 job-hub 技能并只读同步我的招聘平台账号与私信列表（mode: "${mode}"，平台 ${plats}）。`,
    '请先用 skill({ name: "computer-use" }) 确认规则。注意：以下脚本依赖独立 cua_run_code 沙箱里的 cua 句柄 API（getApp/listApps），只能在挂载了独立 cua_run_code 工具的预设（如 standard 传统模式）中执行；若你当前处于 ptc 智能体模式（只有 run_code 和单步 RPC 的 tools.cua、没有 cua_run_code 工具），不要直接执行，请让用户切换到 standard 会话后再运行。确认已在有 cua_run_code 的会话后执行：',
    `const mod = await import(${JSON.stringify(new URL('./cua-inbox.js', import.meta.url).href)})`,
    `const r = await mod.captureInboxViaCua(cua, { appId: 'MSEdge', mode: '${mode}', platforms: ${plats}, openMessagePage: ${mode === 'inbox' ? 'true' : 'false'} })`,
    `inspect(r)`,
    '完成后告诉我文件路径与账号状态即可（同步包写入 ~/.dsh/tmp/job-hub-inbox-*.json 后，求职面板会自动检测并导入，不需要把原始无障碍树或聊天全文贴回对话）。绝不触发登录、验证码、点击会话或发送消息；遇到滑块/安全验证立即停止。',
  ].join('\n')
}

// DEPRECATED for new tasks: legacy window-switching navigator. Use captureAccountsAndInboxViaCua in ./cua-live-loop.js
// (isolated window + URL route guard + tiny delta summaries). Pure parsers in this file remain canonical and unit-tested.
export async function captureInboxViaCua(cua, options = {}) {
  const {
    appId = 'MSEdge',
    mode = 'inbox', // 'accounts' (read open tabs only, zero navigation) | 'inbox' (open/read message list pages)
    platforms = ['boss', 'job51', 'zhilian', 'liepin'],
    openMissingTabs = mode === 'inbox',
    openMessagePage = mode === 'inbox',
    intervalMs = 5000,
    waitMs = 4500,
    maxThreadsPerPlatform = 50,
    accountLabels = {},
    includeActiveChat = false,
  } = options

  const warnings = []
  // Never call getApp on a non-running browser (getApp would implicitly launch it).
  const apps = await cua.listApps()
  const edgeApp = apps.find(a => a.id === appId) || apps.find(a => /edge/i.test(`${a.displayName || ''} ${a.id || ''}`))
  if (!edgeApp || edgeApp.isRunning === false) {
    return {
      ok: false,
      code: 'browser_not_running',
      filePath: '',
      message: '未检测到正在运行的 Microsoft Edge。请先由你本人打开 Edge 并登录招聘平台（插件绝不自动拉起或触发登录），然后再执行同步。',
      accounts: [],
      threadCount: 0,
      warnings,
    }
  }
  const app = await cua.getApp(edgeApp.id)
  let wins = await app.getWindows()
  if (!wins || !wins.length) {
    return { ok: false, code: 'no_browser_window', filePath: '', message: 'Edge 进程存在但未找到可见窗口；请先打开一个 Edge 窗口。', accounts: [], threadCount: 0, warnings }
  }

  const accountsOut = []
  const threadsOut = []
  const treeCache = new Map()
  const readWinTree = async (winObj) => {
    const tree = await winObj.getAccessibilityTree({ maxElements: 1500, maxDepth: 30 })
    treeCache.set(winObj.windowId, tree)
    return tree
  }
  const navigateAddress = async (winObj, tree, url) => {
    const lines = tree.split('\n')
    const addrLine = lines.find(l => l.includes('automationId="view_1017"')) || lines.find(l => l.includes('view_1017')) || lines.find(l => /Edit "[^"]*地址/.test(l))
    if (!addrLine) return false
    const idMatch = addrLine.match(/\[([^\]]+)\]/)
    if (!idMatch) return false
    await winObj.setValue(idMatch[1], url)
    await sleepMs(400)
    await winObj.pressKey('Enter')
    await sleepMs(Math.max(2000, waitMs))
    return true
  }

  const platKeys = platforms.map(p => String(p)).filter(k => Object.prototype.hasOwnProperty.call(INBOX_PLATFORM_DEFS, k)).slice(0, 4)
  for (let pi = 0; pi < platKeys.length; pi++) {
    const key = platKeys[pi]
    const def = INBOX_PLATFORM_DEFS[key]
    if (pi > 0) await sleepMs(Math.max(1500, Number(intervalMs) || 5000))
    wins = await app.getWindows()
    if (!wins.length) { warnings.push('Edge 窗口在中途关闭，已提前结束同步'); break }

    let targetInfo = wins.find(w => def.titleRe.test(w.title || '')) || null
    let winObj = targetInfo ? await app.getWindow(targetInfo.windowId) : null
    let tree = winObj ? await readWinTree(winObj) : ''
    let pageUrl = tree ? extractPageUrl(tree) : ''

    if (!targetInfo || !new RegExp(def.domain.replace('.', '\\.'), 'i').test(`${pageUrl} ${targetInfo?.title || ''} ${tree.slice(0, 800)}`)) {
      // Check other open windows for domain in address bar before navigating any tab.
      for (const w of wins) {
        if (targetInfo && w.windowId === targetInfo.windowId) continue
        const wo = await app.getWindow(w.windowId)
        const wt = await readWinTree(wo)
        const wu = extractPageUrl(wt)
        if (wu.toLowerCase().includes(def.domain) || def.titleRe.test(w.title || '')) {
          targetInfo = w
          winObj = wo
          tree = wt
          pageUrl = wu
          break
        }
      }
    }

    if (!winObj || !targetInfo) {
      if (mode === 'accounts' || !openMissingTabs) {
        accountsOut.push({ accountId: key, platform: key, label: accountLabels[key] || `${def.label}主账号`, accountName: '', status: 'unknown', unreadCount: 0, lastCheckTime: Date.now(), source: 'cua', reason: '未发现该平台已打开的标签页' })
        warnings.push(`${def.label}：未打开对应标签页（纯账号检测模式未导航页面）`)
        continue
      }
      winObj = await app.getWindow(wins[0].windowId)
      const prevTitle = wins[0].title || ''
      const okNav = await navigateAddress(winObj, await readWinTree(winObj), def.homeUrl)
      if (!okNav) {
        accountsOut.push({ accountId: key, platform: key, label: accountLabels[key] || `${def.label}主账号`, accountName: '', status: 'unknown', unreadCount: 0, lastCheckTime: Date.now(), source: 'cua', reason: '未找到浏览器地址栏控件' })
        warnings.push(`${def.label}：未找到地址栏控件，已跳过`)
        continue
      }
      warnings.push(`${def.label}：复用了窗口「${prevTitle.slice(0, 40)}」导航到平台首页`)
      tree = await readWinTree(winObj)
      pageUrl = extractPageUrl(tree)
    }

    // Guard: only read pages whose address bar is on the expected official domain.
    if (pageUrl && !pageUrl.toLowerCase().includes(def.domain)) {
      accountsOut.push({ accountId: key, platform: key, label: accountLabels[key] || `${def.label}主账号`, accountName: '', status: 'unknown', unreadCount: 0, lastCheckTime: Date.now(), source: 'cua', reason: `当前标签域名非 ${def.domain}` })
      warnings.push(`${def.label}：标签页域名不是官方域名（${pageUrl.slice(0, 60)}），为保护隐私未读取页面`)
      continue
    }

    let acc = parseAccountFromTree(key, tree)
    if (mode === 'inbox' && acc.status === 'online' && openMessagePage) {
      const looksMsg = /(chat|message|im|talk|沟通|消息)/i.test(pageUrl) || /chat|消息/.test(wins.find(w => w.windowId === winObj.windowId)?.title || '')
      if (!looksMsg) {
        if (key === 'boss') {
          const ok = await navigateAddress(winObj, tree, def.chatUrl)
          if (!ok) warnings.push('Boss 直聘：未找到地址栏，未能进入沟通列表页')
        } else {
          // For non-Boss platforms, prefer clicking the exact top-nav "消息" Hyperlink (never conversation rows).
          const navNode = parseUiaLines(tree).find(n => n.role === 'Hyperlink' && def.navLabels.includes(n.label))
          if (navNode) {
            await winObj.invoke(navNode.id).catch(() => {})
            await sleepMs(Math.max(2000, waitMs))
          } else if (mode === 'inbox' && def.chatUrl !== def.homeUrl) {
            await navigateAddress(winObj, tree, def.chatUrl)
          } else {
            warnings.push(`${def.label}：页面未找到顶部「消息」入口链接，请手动进入消息中心后再同步`)
          }
        }
        tree = await readWinTree(winObj)
        pageUrl = extractPageUrl(tree)
        acc = parseAccountFromTree(key, tree)
      }
    }

    accountsOut.push({
      accountId: key,
      platform: key,
      label: accountLabels[key] || `${def.label}主账号`,
      accountName: acc.accountName || '',
      status: acc.status,
      unreadCount: acc.unreadCount || 0,
      lastCheckTime: Date.now(),
      source: 'cua',
      reason: acc.reason || '',
    })

    if (acc.status === 'risk') warnings.push(`${def.label}：遇到安全验证/滑块（${acc.reason}），已立即停止该平台，绝不处理验证码`)
    else if (acc.status === 'logged_out') warnings.push(`${def.label}：当前未登录或登录已失效，请在 Edge 中人工登录后再同步`)

    if (mode === 'inbox' && acc.status === 'online') {
      const threads = parseInboxListFromTree(key, tree, { nowTs: Date.now(), maxThreads: maxThreadsPerPlatform })
      for (const t of threads) {
        threadsOut.push({ ...t, accountId: key })
      }
      if (includeActiveChat) {
        // Only attach to threads matched by active visible text (no thread switching, no extra read receipts).
        const activeMsgs = parseActiveChatMessagesFromTree(tree, { maxMessages: 40 })
        if (activeMsgs.length && threads.length) {
          const last = threads[threads.length - 1]
          last.messages = activeMsgs
        }
      }
      if (!threads.length) warnings.push(`${def.label}：已登录但未解析到会话卡片（可能当前不在消息列表页或结构改版）`)
    }
  }

  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const outDir = path.join(os.homedir(), '.dsh', 'tmp')
  await fs.mkdir(outDir, { recursive: true })
  const stamp = Date.now()
  const filePath = path.join(outDir, `job-hub-inbox-${mode}-${stamp}.json`)
  const payload = { kind: 'job-hub-inbox', version: 1, mode, capturedAt: stamp, source: 'cua', accounts: accountsOut, threads: threadsOut }
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8')

  return {
    ok: true,
    mode,
    filePath,
    threadCount: threadsOut.length,
    accounts: accountsOut.map(a => ({ platform: a.platform, status: a.status, accountName: a.accountName, unreadCount: a.unreadCount, reason: a.reason })),
    warningCount: warnings.length,
    warnings: warnings.slice(0, 6),
    note: '同步包已写入本地；求职聚合面板会自动检测并导入（也可在面板点击「立即导入最新同步包」）。',
  }
}
