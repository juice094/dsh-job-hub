// Pure builders/parsers for on-demand job detail page JD extraction (runs inside isolated CDP page context).
import { unwrapEvalResult } from '../collector/platforms.js'

const DETAIL_SPECS = {
  '51job': {
    hostSuffix: '51job.com',
    jdSelectors: ['.bmsg', '.job-detail-content'],
    stripPrefix: '',
  },
  'zhilian': {
    hostSuffix: 'zhaopin.com',
    jdSelectors: ['.describtion-card__detail-content', '[class*="describtion-card__detail-content"]'],
    stripPrefix: '',
  },
  'liepin': {
    hostSuffix: 'liepin.com',
    jdSelectors: ['section.job-intro-container', '.job-intro-container'],
    stripPrefix: '职位介绍',
  },
  'yingjiesheng': {
    hostSuffix: 'yingjiesheng.com',
    jdSelectors: ['.detail-content-common.jobinfo', 'div.jobinfo'],
    stripPrefix: '职位信息',
  },
  'boss': {
    hostSuffix: 'zhipin.com',
    jdSelectors: ['.job-detail-section .job-sec-text', '.job-sec-text'],
    stripPrefix: '',
  },
}

export function detailPlatformFromUrl(url) {
  try {
    const host = new URL(String(url || '')).hostname.toLowerCase()
    for (const [key, spec] of Object.entries(DETAIL_SPECS)) {
      if (host === spec.hostSuffix || host.endsWith('.' + spec.hostSuffix)) return key
    }
    return ''
  } catch { return '' }
}

export function buildDetailExtractScript(platformKey) {
  const spec = DETAIL_SPECS[platformKey]
  if (!spec) throw new Error(`unsupported detail platform: ${platformKey}`)
  const selsJson = JSON.stringify(spec.jdSelectors)
  const strip = JSON.stringify(spec.stripPrefix)
  const useZhilianSsr = platformKey === 'zhilian' ? 'true' : 'false'
  return `(function(){
    try {
      var body = (document.body && document.body.innerText) || '';
      var headTxt = (document.title || '') + ' ' + body.slice(0, 3000);
      if (/安全验证|滑块验证|请完成验证|拖动下方滑块|访问过于频繁/.test(headTxt)) return JSON.stringify({ state: 'blocked' });
      if (/职位已关闭|职位已下架|已停止招聘|职位不存在/.test(body.slice(0, 800))) return JSON.stringify({ state: 'closed' });
      if (/登录后查看完整|登录后即可查看|请先登录后查看|扫码登录后查看/.test(body.slice(0, 2000))) return JSON.stringify({ state: 'login_wall' });
      var sels = ${selsJson};
      var jd = '';
      for (var s = 0; s < sels.length && !jd; s++) {
        var els = document.querySelectorAll(sels[s]);
        for (var i = 0; i < els.length; i++) {
          var t = (els[i].innerText || '').trim();
          if (t.length > jd.length) jd = t;
        }
      }
      var prefix = ${strip};
      if (prefix && jd.indexOf(prefix) === 0) jd = jd.slice(prefix.length).trim();
      var ssrDeg = '', ssrWy = '';
      if (${useZhilianSsr}) {
        try {
          var dp = ((window.__INITIAL_STATE__ || {}).jobDetail || {}).detailedPosition || {};
          ssrDeg = String(dp.education || '').trim();
          ssrWy = String(dp.workingExp || dp.positionWorkingExp || '').trim();
          var ssrJd = String(dp.jobDesc || dp.description || '').replace(/<br\\s*\\/?>/gi, '\\n').replace(/<[^>]+>/g, ' ').replace(/[ \\t]+/g, ' ').trim();
          if (ssrJd.length > jd.length && ssrJd.length >= 120) jd = ssrJd.slice(0, 12000);
        } catch (ignore) {}
      }
      // Header metadata tags (only top 800px to avoid bottom recommendation cards)
      var leaves = Array.prototype.slice.call(document.querySelectorAll('span, div')).filter(function(e){
        if (e.childElementCount !== 0) return false;
        var tx = (e.innerText || '').trim();
        if (tx.length < 2 || tx.length > 20) return false;
        var r = e.getBoundingClientRect();
        return r.width > 0 && r.top >= 0 && r.top < 800;
      });
      var deg = '';
      for (var d = 0; d < leaves.length; d++) {
        var dt = (leaves[d].innerText || '').trim().replace(/^统招/, '');
        if (/^(本科|大专|硕士|博士|学历不限)$/.test(dt)) { deg = dt; break; }
      }
      var wy = '';
      for (var w = 0; w < leaves.length; w++) {
        var wt = (leaves[w].innerText || '').trim();
        if (/^(无需经验|经验不限|在校生\\/应届生|\\d+\\s*[-~]\\s*\\d+\\s*年.*|\\d+年以上|应届.*)$/.test(wt)) { wy = wt; break; }
      }
      return JSON.stringify({ state: jd.length >= 120 ? 'ok' : 'no_jd', jdText: jd.slice(0, 12000), degree: ssrDeg || deg, workYear: ssrWy || wy, pageTitle: String(document.title || '').slice(0, 80) });
    } catch (e) { return JSON.stringify({ state: 'error', error: String(e).slice(0, 120) }); }
  })()`
}

export function parseDetailResult(raw) {
  const val = unwrapEvalResult(raw)
  let obj = val
  if (typeof val === 'string') {
    try { obj = JSON.parse(val) } catch { return { state: 'error', error: 'invalid JSON from page' } }
  }
  if (!obj || typeof obj !== 'object') return { state: 'error', error: 'empty detail result' }
  return {
    state: String(obj.state || 'error'),
    jdText: typeof obj.jdText === 'string' ? obj.jdText.slice(0, 12000) : '',
    degree: typeof obj.degree === 'string' ? obj.degree.slice(0, 20) : '',
    workYear: typeof obj.workYear === 'string' ? obj.workYear.slice(0, 30) : '',
    pageTitle: String(obj.pageTitle || '').slice(0, 80),
    error: obj.error ? String(obj.error).slice(0, 120) : '',
  }
}
