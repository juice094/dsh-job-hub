const API = '/api/dsh-job-hub'

export async function apiFetch(path, { method = 'GET', body, timeoutMs = 60000 } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body !== undefined ? { 'content-type': 'application/json', accept: 'application/json' } : { accept: 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const ct = res.headers.get('content-type') || ''
  if (!ct.includes('json')) throw new Error(`请求未返回 JSON（HTTP ${res.status}）：请确认 DSH 页面已登录`)
  const json = await res.json()
  if (!res.ok || json.ok === false) throw new Error(json?.error?.message || `HTTP ${res.status}`)
  return json.data
}

// Input unit is k (thousand yuan): 260k -> 26万, 20k -> 20k.
export function fmtK(k) {
  if (k === null || k === undefined || !Number.isFinite(Number(k))) return '-'
  const n = Number(k)
  return n >= 100 ? `${(n / 10).toFixed(1).replace(/\.0$/, '')}万` : `${Math.round(n * 10) / 10}k`
}

export function fmtWan(w) {
  if (w === null || w === undefined || !Number.isFinite(Number(w))) return '-'
  return `${w}万`
}

export function fmtTime(ms) {
  if (!ms) return '-'
  const d = new Date(Number(ms))
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString()
}

export const TRACK_LABEL = {
  '': '未登记', registered: '已登记', applied: '已投递', test: '笔试/测评',
  interview: '面试中', offer: 'Offer', rejected: '未通过', closed: '已结束',
}

export function taskStatusLabel(s) {
  return ({
    new: '新入库', queued: '待确认中', approved: '已批准', executing: '执行中', simulated: '模拟完成',
    done: '已执行', failed: '失败', rejected: '已拒绝', archived: '已归档',
    pending: '待人工确认', running: '执行中', succeeded: '成功', stopped: '已急停', cancelled: '已取消',
  })[s] || s
}

export function defaultGreeting(job, profile = {}) {
  const intro = profile.selfIntro || (profile.advantages ? String(profile.advantages).slice(0, 40) : '')
  const company = job.company ? `${job.company}的` : ''
  return `您好！我对${company}「${job.title}」很感兴趣${intro ? `，${intro}` : ''}。方便的话可以进一步沟通岗位细节吗？期待回复！`
}

export const SAMPLE_TEXT = `## Java开发
8-14k·15薪
投简历聊一聊
北京-朝阳区应届本科学生可投招1人11月25日更新
吴女士当前在线已认证
HRBP·泰康养老保险股份有限公司
任职要求：具备扎实的Java基础，熟悉SpringCloud、SpringBoot、MyBatis等技术栈；
熟悉MySQL、Oracle、Redis等常用数据存储技术；熟悉Linux常用命令、Nginx原理及配置，熟悉docker。
截止日期：2027年11月10日
招聘人数：1人

## （JAVA/go）后端开发工程师（27届校招）
8-18k·16薪
聊一聊
厦门-湖里区应届本科学生可投招1人今日更新
高先生当前在线已认证
招聘经理·厦门亿联网络技术股份有限公司
熟悉至少一种后端开发语言（Java / Go / C++ 等），了解微服务、分布式系统，熟悉 MySQL、Redis、消息队列。
截止日期：2027年09月03日
招聘人数：1人

## Java校招-J15117
20-30k·13薪
投简历聊一聊
北京-海淀区应届本科学生可投招1人11月13日更新
李女士1小时前在线已认证
研发经理·慧策|旺店通(掌上先机)
熟练掌握Java编程语言，熟悉Spring Boot、MyBatis，了解Docker、CI/CD。
截止日期：2027年05月18日
招聘人数：1人

## Java工程师-校招/实习转正-高潜（J15117）
20-40k·13薪
投简历聊一聊
北京-海淀区应届本科学生可投招100人9月11日更新
牛女士2分钟前在线已认证
研发经理·慧策|旺店通(掌上先机)
截止日期：2027年09月11日
招聘人数：100人`

export const PLATFORMS_SYNC = [
  { key: 'boss', label: 'Boss直聘' },
  { key: 'job51', label: '前程无忧 51job' },
  { key: 'zhilian', label: '智联招聘' },
  { key: 'liepin', label: '猎聘' },
]

export const PLATFORM_LABELS = {
  boss: 'Boss直聘', job51: '前程无忧', '51job': '51job', zhilian: '智联招聘', liepin: '猎聘',
  yingjiesheng: '应届生', remotive: 'Remotive', 'remotive-ai': 'Remotive', 'remotive-tech': 'Remotive',
  jobicy: 'Jobicy', paste: '手动导入', manual: '手动录入', mock: '示例', nowcoder: '牛客',
}

export function platformLabel(p) {
  return PLATFORM_LABELS[p] || p || '-'
}

export const ACCOUNT_STATUS_LABEL = {
  unknown: '未检测', online: '在线正常', logged_out: '未登录/失效', risk: '风控验证中', disabled: '已停用',
}

export function accountStatusLabel(status, enabled = true) {
  if (!enabled) return ACCOUNT_STATUS_LABEL.disabled
  return ACCOUNT_STATUS_LABEL[status] || status || ACCOUNT_STATUS_LABEL.unknown
}

export function accountStatusTone(status, enabled = true) {
  if (!enabled || status === 'disabled') return 'idle'
  if (status === 'online') return 'ok'
  if (status === 'risk') return 'warn'
  if (status === 'logged_out') return 'err'
  return 'idle'
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text ?? ''))
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = String(text ?? '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return ok
    } catch { return false }
  }
}
