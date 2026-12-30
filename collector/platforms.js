// Clean-room platform interface facts & response mappers for dsh-job-hub.
// Facts (endpoint URLs, parameter names, JSON keys, DOM hooks, risk signals) researched from:
// - shengjidaguai-china/BossHunter (PolyForm-Noncommercial-1.0.0; facts only, no code copied)
// - zhipin.com site pattern notes (securityId required on detail URLs; PUA font digits)
// Implemented independently in JS under MIT. Read-only collection; never calls chat/apply APIs.

const stripPua = (s) => String(s ?? '').replace(/[\uE000-\uF8FF]/g, '').trim()

function isHost(url, suffix) {
  try { return new URL(url).hostname.toLowerCase().endsWith(suffix) } catch { return false }
}

function strOrName(v) {
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (v && typeof v === 'object' && typeof v.name === 'string') return v.name.trim()
  return ''
}

export const PLATFORM_CATALOG = [
  {
    kind: 'boss', platform: 'boss', label: 'Boss直聘', mode: 'dom', cityField: 'city', defaultCityCode: '101020100',
    cities: { 全国: '100010000', 北京: '101010100', 上海: '101020100', 广州: '101280100', 深圳: '101280600', 杭州: '101210100' },
    notes: '搜索页 DOM 卡片读取（href 自带 securityId）；薪资数字有私有字体混淆，已剥离异常字形码，个别数字可能缺失。',
  },
  {
    kind: 'job51', platform: '51job', label: '前程无忧 51job', mode: 'api', cityField: 'jobArea', defaultCityCode: '020000',
    cities: { 北京: '010000', 上海: '020000', 广州: '030200', 深圳: '040000', 杭州: '080200' },
    notes: '页面上下文同源 fetch search-pc（一次返回列表+jobDescribe 全文）；宿主页必须是 we.51job.com，单次只取 1 页（20 条）。',
  },
  {
    kind: 'zhilian', platform: 'zhilian', label: '智联招聘', mode: 'dom', cityField: 'cityId', defaultCityCode: '538',
    cities: { 北京: '530', 上海: '538', 广州: '763', 深圳: '765', 杭州: '653' },
    notes: '新 /jobs/ 页直读 SSR window.__INITIAL_STATE__.positionList：薪资未遮罩、详情URL、完整JD、学历/经验/发布时间/HR回复标签齐全，不破解 SVG 遮罩。',
  },
  {
    kind: 'liepin', platform: 'liepin', label: '猎聘', mode: 'dom', cityField: 'dqs', defaultCityCode: '020',
    cities: { 北京: '010', 上海: '020', 广州: '050020', 深圳: '050090', 杭州: '070020' },
    notes: '搜索 URL 城市参数必须用 dqs（city 参数会被忽略）；详情页 2026-08 起跳 wow.liepin.com，首期只读列表不抓详情。',
  },
  {
    kind: 'yingjiesheng', platform: 'yingjiesheng', label: '应届生求职网', mode: 'dom', cityField: 'jobarea', defaultCityCode: '000000',
    cities: { 全国: '000000', 北京: '010000', 上海: '020000', 广州: '030200', 深圳: '040000', 杭州: '080200' },
    notes: '直读 q.yingjiesheng.com/jobs/search/ 列表叶子节点（城市/经验/学历/技能标签），清洗详情 URL 跟踪参数；只读列表不抓详情。',
  },
]

export function catalogMeta() {
  return PLATFORM_CATALOG.map(({ kind, platform, label, mode, cities, defaultCityCode, notes }) => ({ kind, platform, label, mode, cities, defaultCityCode, notes }))
}

export function resolveCityCode(kind, cityOrCode) {
  const meta = PLATFORM_CATALOG.find(p => p.kind === kind)
  if (!meta) throw new Error(`unknown platform kind: ${kind}`)
  const v = String(cityOrCode ?? '').trim()
  if (!v) return meta.defaultCityCode
  if (meta.cities[v]) return meta.cities[v]
  if (/^[0-9]{3,10}(,[0-9]{3,10})*$/.test(v)) return v
  throw new Error(`未知城市「${v}」（可用：${Object.keys(meta.cities).join('/')}，或直接填城市编码）`)
}

// Extra search query params (verified per-platform codes), never overriding core paging/keyword/city params.
const RESERVED_EXTRA_KEYS = new Set(['keyword', 'query', 'jobArea', 'city', 'cityId', 'dqs', 'page', 'pageNum', 'pageSize', 'start', 'count', 'api_key', 'timestamp', 'key', 'kw'])

export function cleanExtraParams(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= 12) break
    if (!/^[a-zA-Z0-9_]{1,30}$/.test(k) || RESERVED_EXTRA_KEYS.has(k)) continue
    if (v === null || v === undefined) continue
    const s = String(v).trim().slice(0, 100)
    if (s) out[k] = s
  }
  return out
}

function mergeExtraParams(u, extraParams) {
  for (const [k, v] of Object.entries(cleanExtraParams(extraParams))) u.searchParams.set(k, v)
}

export function buildHostUrl(kind, { keyword = '', cityCode = '', page = 1, extraParams = {} } = {}) {
  const kw = encodeURIComponent(String(keyword ?? '').trim())
  const extra = cleanExtraParams(extraParams)
  const suffix = Object.keys(extra).length ? `&${new URLSearchParams(extra).toString()}` : ''
  switch (kind) {
    case 'boss': {
      const base = `https://www.zhipin.com/web/geek/jobs?query=${kw}&city=${encodeURIComponent(cityCode)}`
      return (page > 1 ? `${base}&page=${page}` : base) + suffix
    }
    case 'job51':
      return `https://we.51job.com/pc/search?jobArea=${encodeURIComponent(cityCode)}&keyword=${kw}` + suffix
    case 'zhilian':
      return `https://www.zhaopin.com/jobs/?jl=${encodeURIComponent(cityCode)}&kw=${kw}` + suffix
    case 'liepin':
      return `https://www.liepin.com/zhaopin/?key=${kw}&dqs=${encodeURIComponent(cityCode)}` + suffix
    case 'yingjiesheng':
      return `https://q.yingjiesheng.com/jobs/search/?jobarea=${encodeURIComponent(cityCode)}&keyword=${kw}` + suffix
    default:
      throw new Error(`unknown platform kind: ${kind}`)
  }
}

// DOM scripts return a synchronous JSON string (no Promise dependency in WebBridge evaluate).
export function buildDomScript(kind, { page = 1 } = {}) {
  if (kind === 'boss') {
    return `(function(){
      var bodyText = (document.body && document.body.innerText || '').slice(0, 2000);
      if (/安全验证|滑动验证|人机验证/.test(document.title + ' ' + bodyText) || /\\/web\\/user\\/|security/i.test(location.pathname)) {
        return JSON.stringify({ state: 'blocked', reason: 'risk_or_login_redirect', cards: [] });
      }
      var closed = /职位已关闭|职位已下架|页面不存在/.test(bodyText.slice(0, 300));
      var wraps = Array.prototype.slice.call(document.querySelectorAll('.job-card-wrap'));
      if (!wraps.length) {
        var emptyText = /没有找到|暂无|未搜索到/.test(bodyText);
        return JSON.stringify({ state: closed ? 'blocked' : (emptyText ? 'empty' : 'waiting'), cards: [] });
      }
      var cards = [];
      wraps.forEach(function(wrap){
        var box = wrap.querySelector('.job-card-box') || wrap;
        var nameEl = box.querySelector('.job-name');
        var a = nameEl ? (nameEl.tagName === 'A' ? nameEl : (nameEl.querySelector('a') || nameEl.closest('a'))) : null;
        if (!nameEl || !a || !a.href) return;
        var salEl = box.querySelector('.job-salary') || box.querySelector('.salary');
        var compEl = box.querySelector('.company-name') || box.querySelector('.job-card-company') || box.querySelector('.boss-name');
        var locEl = box.querySelector('.company-location') || box.querySelector('.job-area');
        var tags = Array.prototype.slice.call(box.querySelectorAll('.tag-list li, .tag-list span')).map(function(t){ return t.textContent.trim(); }).filter(Boolean);
        var hrM = (box.innerText || '').match(/刚刚活跃|当前活跃|今日活跃|本周活跃|\d+分钟前活跃|\d+小时前活跃|\d+天内活跃|本月活跃/);
        cards.push({ title: nameEl.textContent.trim(), salary: salEl ? salEl.textContent.trim() : '', company: compEl ? compEl.textContent.trim() : '', city: locEl ? locEl.textContent.trim() : '', href: a.href, tags: tags, hrActive: hrM ? hrM[0] : '' });
      });
      return JSON.stringify({ state: cards.length ? 'ready' : 'selector_changed', cards: cards });
    })()`
  }
  if (kind === 'zhilian') {
    return `(function(){
      var text = ((document.body && document.body.innerText) || '').slice(0, 2000);
      if (/安全验证|滑动验证|访问异常|人机验证/.test(document.title + ' ' + text)) {
        return JSON.stringify({ state: 'blocked', reason: 'risk_or_captcha', cards: [] });
      }
      var st = window.__INITIAL_STATE__ || {};
      var list = Array.isArray(st.positionList) ? st.positionList : [];
      if (!list.length) return JSON.stringify({ state: 'empty', cards: [] });
      var cards = [];
      list.forEach(function(it){
        var tags = [];
        if (Array.isArray(it.skillLabel)) it.skillLabel.forEach(function(s){ var v = (s && (s.value || s.name)) || (typeof s === 'string' ? s : ''); if (v && tags.indexOf(v) < 0 && tags.length < 6) tags.push(v); });
        else if (Array.isArray(it.jobSkillTags)) it.jobSkillTags.forEach(function(s){ if (s && s.name && tags.indexOf(s.name) < 0 && tags.length < 6) tags.push(s.name); });
        var staff = (it.staffCard && typeof it.staffCard === 'object') ? it.staffCard : {};
        var hrParts = [staff.hrOnlineState || '', staff.hrStateInfo || staff.lastOnlineTimeText || ''].filter(Boolean);
        cards.push({
          title: String(it.name || '').trim(),
          salary: String(it.salary60 || '').trim(),
          company: String(it.companyName || '').trim(),
          city: String(it.workCity || '').trim(),
          href: String(it.positionURL || it.positionUrl || ''),
          externalId: String(it.number || it.jobId || ''),
          jdText: String(it.jobDescription || it.jobSummary || '').slice(0, 12000),
          tags: tags,
          degree: String(it.education || ''),
          workYear: String(it.workingExp || ''),
          publishTime: String(it.publishTime || '').slice(0, 19),
          hrActive: hrParts.join(' · ').slice(0, 50),
          workType: String(it.workType || ''),
        });
      });
      return JSON.stringify({ state: cards.length ? 'ready' : 'empty', cards: cards });
    })()`
  }
  if (kind === 'liepin') {
    return `(function(){
      var text = ((document.body && document.body.innerText) || '').slice(0, 3000);
      if (/滑动验证|安全验证|访问过于频繁|请完成安全验证|人机验证/.test(document.title + ' ' + text)) {
        return JSON.stringify({ state: 'blocked', reason: 'captcha_or_rate', cards: [] });
      }
      var anchors = Array.prototype.slice.call(document.querySelectorAll('a[data-nick="job-detail-job-info"]'));
      if (!anchors.length) {
        anchors = Array.prototype.slice.call(document.querySelectorAll('div.job-detail-box a[href*="/job/"]'));
      }
      if (!anchors.length) {
        var emptyText = /没有找到|暂无满足|未找到/.test(text);
        return JSON.stringify({ state: emptyText ? 'empty' : 'waiting', cards: [] });
      }
      var cards = [];
      anchors.forEach(function(a){
        var href = (a.href || '').trim();
        var id = (a.getAttribute('data-jobid') || '').trim();
        var box = a.closest('.job-detail-box') || a.parentElement;
        var compEl = box ? box.querySelector("div[data-nick='job-detail-company-info'] .ellipsis-1") : null;
        var atext = (a.innerText || '').replace(/\\s+/g, ' ');
        var cityM = atext.match(/【\\s*([^】]+?)\\s*】/);
        var cityTxt = cityM ? cityM[1].trim() : '';
        if (/专项|社招|校招|急聘/.test(cityTxt)) cityTxt = '';
        var spans = Array.prototype.slice.call(a.querySelectorAll('span')).map(function(s){ return (s.innerText || '').trim(); }).filter(Boolean);
        var salSpan = spans.find(function(s){ return /^\\d+(\\.\\d+)?[-~]\\d+(\\.\\d+)?[kK](·\\d+薪)?$|^面议$/.test(s); });
        var salM = atext.match(/(\\d+\\s*-\\s*\\d+\\s*[kK](?:·\\d+薪)?|\\d+\\s*[kK](?:·\\d+薪)?|面议)/i);
        var degreeM = spans.map(function(s){ var m = s.match(/本科|大专|硕士|博士/); return m ? m[0] : ''; }).find(Boolean) || '';
        var workSpan = spans.find(function(s){ return /^\\d+[-~]?\\d*年(以上|及以下)?$|^无需经验$|^经验不限$|^实习$|应届|在校/.test(s); });
        var titleEl = a.querySelector('.jobTitleBox .ellipsis-1') || a.querySelector('.ellipsis-1') || a.querySelector('.job-title');
        var title = titleEl ? titleEl.innerText : '';
        cards.push({ id: id, href: href, title: String(title).replace(/^招聘/, '').trim(), company: compEl ? compEl.innerText.trim() : '', city: cityTxt, salary: salSpan || (salM ? salM[0].replace(/\\s+/g, '') : ''), degree: degreeM, workYear: workSpan || '' });
      });
      return JSON.stringify({ state: cards.length ? 'ready' : 'selector_changed', cards: cards });
    })()`
  }
  if (kind === 'yingjiesheng') {
    return `(function(){
      var bodyText = ((document.body && document.body.innerText) || '').slice(0, 2000);
      if (/安全验证|滑块|访问验证/.test(document.title + ' ' + bodyText)) return JSON.stringify({ state: 'blocked', reason: 'captcha', cards: [] });
      var as = Array.prototype.slice.call(document.querySelectorAll('a.search-list-href, a[href*="q.yingjiesheng.com/jobdetail/"]'));
      var seen = {}, cards = [];
      as.forEach(function(a){
        var cleanHref = (a.href || '').split('?')[0];
        if (!cleanHref || seen[cleanHref]) return;
        seen[cleanHref] = true;
        var box = a.closest('.item-content') || a;
        var leaves = Array.prototype.slice.call(box.querySelectorAll('span,div,p')).filter(function(e){ return e.children.length === 0; }).map(function(e){ return (e.innerText || '').trim(); }).filter(function(t){ return t && t.length <= 40; });
        if (!leaves.length) return;
        var typeIdx = leaves.findIndex(function(t){ return /^(国企|外资|民营|合资|事业单位|上市公司|其他企业)/.test(t); });
        var company = typeIdx > 0 ? leaves[typeIdx - 1] : '';
        var salLeaf = leaves.find(function(t){ return /\\d+.*(万|千|[kK]|元)/.test(t) && !/补贴|人$/.test(t); }) || '';
        var degree = leaves.find(function(t){ return /^(本科|大专|硕士|博士|学历不限)$/.test(t); }) || '';
        var workYear = leaves.find(function(t){ return /在校|应届|无需经验|经验不限|^\\d+[-~]?\\d*年/.test(t); }) || '';
        var city = leaves.find(function(t){ return /^[\\u4e00-\\u9fa5]{2,6}[-·][\\u4e00-\\u9fa5]{2,6}$/.test(t); }) || (leaves[1] && !/经验|应届|在校/.test(leaves[1]) ? leaves[1] : '');
        var skills = leaves.slice(4, typeIdx > 0 ? typeIdx - 1 : undefined).filter(function(t){ return t !== company && !/补贴|人$|国企|外资|民营/.test(t); }).slice(0, 6);
        cards.push({ title: leaves[0], salary: salLeaf, company: company, city: city, href: cleanHref, externalId: '', tags: skills, degree: degree, workYear: workYear, jdText: leaves.slice(0, 18).join(' ') });
      });
      if (!cards.length) return JSON.stringify({ state: /暂无|没有找到|未找到/.test(bodyText) ? 'empty' : 'waiting', cards: [] });
      return JSON.stringify({ state: 'ready', cards: cards });
    })()`
  }
  throw new Error(`${kind} is not a DOM mode platform`)
}

// API kickoff stores result into a window global; polling script reads it synchronously.
// Works regardless of whether WebBridge evaluate awaits Promises.
export function buildApiKickoffScript(kind, { keyword = '', cityCode = '', page = 1, extraParams = {} } = {}) {
  const pageSize = 20
  let url
  if (kind === 'job51') {
    const u = new URL('https://we.51job.com/api/job/search-pc')
    u.searchParams.set('api_key', '51job')
    u.searchParams.set('timestamp', String(Date.now()))
    u.searchParams.set('keyword', keyword)
    u.searchParams.set('searchType', '2')
    u.searchParams.set('jobArea', cityCode)
    u.searchParams.set('pageNum', String(page))
    u.searchParams.set('pageSize', String(pageSize))
    u.searchParams.set('sortType', '0')
    u.searchParams.set('source', '1')
    u.searchParams.set('scene', '7')
    mergeExtraParams(u, extraParams)
    url = u.toString()
  } else if (kind === 'zhilian') {
    const u = new URL('https://fe-api.zhaopin.com/c/i/sou')
    u.searchParams.set('keyword', keyword)
    u.searchParams.set('cityId', cityCode)
    u.searchParams.set('start', String((page - 1) * pageSize))
    u.searchParams.set('count', String(pageSize))
    mergeExtraParams(u, extraParams)
    url = u.toString()
  } else {
    throw new Error(`${kind} is not an API mode platform`)
  }
  const urlLit = JSON.stringify(url)
  return `(function(){
    window.__dshJobHubApiOut = { done: false };
    fetch(${urlLit}, { method: 'GET', credentials: 'include', headers: { 'Accept': 'application/json, text/plain, */*' } })
      .then(function(r){ return r.text().then(function(t){ window.__dshJobHubApiOut = { done: true, httpStatus: r.status, contentType: (r.headers.get('content-type') || ''), body: t.slice(0, 3000000) }; }); })
      .catch(function(e){ window.__dshJobHubApiOut = { done: true, error: String(e), httpStatus: 0, body: '' }; });
    return 'started';
  })()`
}

export const POLL_API_SCRIPT = 'JSON.stringify(window.__dshJobHubApiOut || null)'

export function unwrapEvalResult(raw) {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) } catch { return raw }
  }
  if (typeof raw === 'object') {
    if (typeof raw.result === 'string') return unwrapEvalResult(raw.result)
    if (raw.result && typeof raw.result.value === 'string') return unwrapEvalResult(raw.result.value)
    if (typeof raw.value === 'string') return unwrapEvalResult(raw.value)
    if (raw.value !== undefined && typeof raw.value !== 'object') return raw.value
  }
  return raw
}

function mapBossCards(cards) {
  const out = []
  for (const c of cards || []) {
    const title = stripPua(c.title).slice(0, 200)
    if (!title || !isHost(c.href, 'zhipin.com')) continue
    const m = String(c.href).match(/job_detail\/([^./?]+)\.html/)
    const externalId = m ? m[1] : ''
    out.push({
      platform: 'boss',
      externalId,
      title,
      company: stripPua(c.company).slice(0, 120),
      city: stripPua(c.city).split(/[·\s]/)[0].slice(0, 60),
      salary: stripPua(c.salary).slice(0, 60),
      url: c.href, // keep full securityId & lid
      jdText: '',
      tags: (Array.isArray(c.tags) ? c.tags : []).map(stripPua).filter(t => t && !/^(\d+-\d+年|\d+年以内|本科|大专|硕士)$/.test(t)).slice(0, 6),
      hrActive: String(c.hrActive || '').slice(0, 40),
    })
  }
  return out
}

function mapLiepinCards(cards) {
  const out = []
  for (const c of cards || []) {
    const title = String(c.title ?? '').trim().slice(0, 200)
    const href = String(c.href ?? '').trim()
    if (!title || !isHost(href, 'liepin.com')) continue
    const cleanUrl = href.split('?')[0]
    const m = cleanUrl.match(/\/(?:job|a)\/(\d+)\.shtml/)
    const externalId = String(c.id || (m ? m[1] : ''))
    const deg = String(c.degree || '').trim()
    const wy = String(c.workYear || '').trim()
    out.push({ platform: 'liepin', externalId, title, company: String(c.company ?? '').trim(), city: String(c.city ?? '').trim(), salary: String(c.salary ?? '').trim(), url: cleanUrl, jdText: '', tags: [deg, wy].filter(Boolean), degree: deg, workYear: wy })
  }
  return out
}

function mapYingjieshengCards(cards) {
  const out = []
  for (const c of cards || []) {
    const title = String(c.title ?? '').trim().slice(0, 200)
    const url = String(c.href ?? '').trim()
    if (!title || !isHost(url, 'yingjiesheng.com')) continue
    const m = url.match(/jobdetail\/(\d+)\.html/)
    const externalId = m ? m[1] : ''
    out.push({
      platform: 'yingjiesheng',
      externalId,
      title,
      company: String(c.company || '').trim().slice(0, 120),
      city: String(c.city || '').split('·')[0].trim().slice(0, 30),
      salary: String(c.salary || '').trim().slice(0, 60),
      url,
      jdText: String(c.jdText || '').slice(0, 2000),
      tags: [c.degree, c.workYear].filter(Boolean).concat(Array.isArray(c.tags) ? c.tags.slice(0, 5) : []).slice(0, 8),
      degree: String(c.degree || '').trim(),
      workYear: String(c.workYear || '').trim(),
    })
  }
  return out
}

function mapZhilianCards(cards) {
  const out = []
  for (const c of cards || []) {
    const title = String(c.title ?? '').trim().slice(0, 200)
    const url = String(c.href ?? '').trim()
    if (!title || !isHost(url, 'zhaopin.com')) continue
    const m = url.match(/jobdetail\/([^./?]+)\.htm/)
    const externalId = String(c.externalId || (m ? m[1] : '')).slice(0, 160)
    out.push({
      platform: 'zhilian',
      externalId,
      title,
      company: String(c.company || '').trim().slice(0, 120),
      city: String(c.city || '').trim().slice(0, 60),
      salary: stripPua(c.salary).slice(0, 60),
      url,
      jdText: stripHtmlInline(c.jdText, 12000),
      tags: (Array.isArray(c.tags) ? c.tags : []).map(stripPua).filter(Boolean).slice(0, 8),
      degree: String(c.degree || '').trim(),
      workYear: String(c.workYear || '').trim(),
      publishTime: String(c.publishTime || '').slice(0, 19),
      hrActive: String(c.hrActive || '').slice(0, 50),
      workType: String(c.workType || '').trim(),
    })
  }
  return out
}

export function parseDomResult(kind, rawEvalResult) {
  const payload = unwrapEvalResult(rawEvalResult)
  if (!payload || typeof payload !== 'object') return { state: 'waiting', level: 0, items: [] }
  if (payload.state === 'blocked') return { state: 'blocked', level: 3, items: [], message: payload.reason || '页面出现验证/风控或跳转登录' }
  if (payload.state === 'empty') return { state: 'empty', level: 0, items: [] }
  if (payload.state === 'waiting') return { state: 'waiting', level: 0, items: [] }
  if (payload.state === 'selector_changed') return { state: 'blocked', level: 2, items: [], message: '卡片容器存在但解析为空，疑似页面改版' }
  const items = kind === 'boss' ? mapBossCards(payload.cards) : kind === 'zhilian' ? mapZhilianCards(payload.cards) : kind === 'yingjiesheng' ? mapYingjieshengCards(payload.cards) : mapLiepinCards(payload.cards)
  if (items.length === 0) return { state: 'blocked', level: 2, items: [], message: '解析结果为空，疑似选择器失效' }
  return { state: 'ready', level: 0, items, total: items.length }
}

function hasHardSignal(text) {
  return /验证|滑块|captcha|verify|登录|login|封|ban|风控/i.test(String(text ?? ''))
}

function buildJob51HrActive(it) {
  const primary = stripPua(it.hrActiveStatusGreen) || (it.hrIsOnline === true || String(it.hrIsOnline) === 'true' ? '在线' : '')
  const labels = [...(Array.isArray(it.onlineHrLabelList) ? it.onlineHrLabelList : []), ...(Array.isArray(it.hrLabels) ? it.hrLabels : [])].map(x => stripPua(x))
  const reply = labels.find(l => /分钟前回复|小时前回复|今日回复\d+|1天内处理|回复率高/.test(l)) || ''
  return [primary, reply].filter(Boolean).join(' · ').slice(0, 50)
}

export function parseApiOut(kind, outRaw) {
  const out = outRaw && typeof outRaw === 'object' ? outRaw : unwrapEvalResult(outRaw)
  if (!out || typeof out !== 'object' || !out.done) return { state: 'waiting', level: 0, items: [] }
  const httpStatus = Number(out.httpStatus || 0)
  const bodyText = String(out.body ?? '')
  if (out.error || httpStatus !== 200) {
    return { state: 'blocked', level: 3, items: [], message: `HTTP ${httpStatus}${out.error ? ' ' + String(out.error).slice(0, 120) : ''}（接口请求失败，立即停止）` }
  }
  const trimmed = bodyText.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { state: 'blocked', level: 3, items: [], message: `返回非 JSON（content-type=${String(out.contentType).slice(0, 60)}），疑似验证墙` }
  }
  let data
  try { data = JSON.parse(trimmed) } catch {
    return { state: 'blocked', level: 1, items: [], message: 'JSON 解析失败，接口结构可能变化' }
  }

  if (kind === 'job51') {
    const status = String(data.status ?? data.code ?? '')
    const msg = String(data.message || data.msg || '')
    const jobBlock = data?.resultbody?.job && typeof data.resultbody.job === 'object' ? data.resultbody.job : {}
    const list = Array.isArray(jobBlock.items) ? jobBlock.items : []
    const total = Number(jobBlock.totalCount ?? jobBlock.total ?? list.length) || 0
    if (status !== '1') {
      const hard = hasHardSignal(`${msg} ${JSON.stringify(jobBlock).slice(0, 200)}`)
      return { state: 'blocked', level: hard ? 3 : 2, items: [], message: `status=${status} ${msg}`.trim() }
    }
    if (list.length === 0) {
      if (total === 0) return { state: 'empty', level: 0, items: [], total: 0 }
      return { state: 'blocked', level: 2, items: [], message: `status=1 但列表为空（total=${total}），触发保护性停止` }
    }
    const items = []
    for (const it of list.slice(0, 20)) {
      const title = stripPua(it.jobName).slice(0, 200)
      const id = it.jobId !== undefined && it.jobId !== null ? String(it.jobId) : ''
      if (!title) continue
      const area = stripPua(it.jobAreaString)
      items.push({
        platform: '51job',
        externalId: id,
        title,
        company: strOrName(it.fullCompanyName) || strOrName(it.companyName),
        salary: stripPua(it.provideSalaryString),
        city: area ? area.split('·')[0].trim() : '',
        url: isHost(it.jobHref, '51job.com') ? it.jobHref : '',
        jdText: stripHtmlInline(it.jobDescribe, 12000),
        tags: [
          ...[it.degreeString, it.workYearString].map(x => stripPua(x)).filter(Boolean).slice(0, 2),
          ...(stripPua(it.applyTimeText) ? [stripPua(it.applyTimeText).slice(0, 20)] : []),
        ].slice(0, 4),
        degree: stripPua(it.degreeString),
        workYear: stripPua(it.workYearString),
        publishTime: String(it.issueDateString || it.confirmDateString || '').slice(0, 19),
        hrActive: buildJob51HrActive(it),
      })
    }
    return { state: 'ready', level: 0, items, total }
  }

  if (kind === 'zhilian') {
    const code = Number(data.code ?? data.apiCode)
    const results = Array.isArray(data?.data?.results) ? data.data.results : []
    const numTotal = Number(data?.data?.numTotal ?? data?.data?.numFound ?? results.length) || 0
    if (code !== 200) {
      const msg = String(data.message || data.msg || '')
      return { state: 'blocked', level: hasHardSignal(msg) ? 3 : 2, items: [], message: `code=${code} ${msg}`.trim() }
    }
    if (results.length === 0) {
      if (numTotal === 0) return { state: 'empty', level: 0, items: [], total: 0 }
      return { state: 'blocked', level: 2, items: [], message: `code=200 但 results 为空（numTotal=${numTotal}）` }
    }
    const items = []
    for (const it of results.slice(0, 20)) {
      const id = strOrName(it.number) || strOrName(it.jobId) || strOrName(it.positionId)
      const title = stripPua(it.jobName || it.positionName || it.name).slice(0, 200)
      if (!title || !id) continue
      const rawUrl = strOrName(it.positionURL) || strOrName(it.url)
      let url = ''
      if (rawUrl && isHost(rawUrl, 'zhaopin.com')) url = rawUrl
      else url = `https://www.zhaopin.com/jobdetail/${encodeURIComponent(id)}.htm`
      items.push({
        platform: 'zhilian',
        externalId: id,
        title,
        company: strOrName(it.companyName) || strOrName(it.company) || strOrName(it.fullCompanyName),
        salary: stripPua(it.salary || it.salaryStr || it.jobSalary),
        city: strOrName(it.cityName) || strOrName(it.workCity) || strOrName(it.city),
        url,
        jdText: stripHtmlInline(it.jobDesc || it.positionDesc || it.jobDescribe, 8000),
        tags: [strOrName(it.workingExp || it.workYear), strOrName(it.education || it.degree)].filter(Boolean).slice(0, 4),
        degree: strOrName(it.education || it.degree),
        workYear: strOrName(it.workingExp || it.workYear),
      })
    }
    return { state: 'ready', level: 0, items, total: numTotal }
  }

  throw new Error(`unknown api platform kind: ${kind}`)
}

function stripHtmlInline(text, maxLen) {
  return String(text ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}
