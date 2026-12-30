// User-triggered browser assistance for resume sync & chat preparation.
// Safety invariants:
// - Resume fill ONLY runs on the user's currently active browser tab AFTER verifying its hostname
//   belongs to the chosen platform whitelist. Never navigates or clicks save/publish.
// - DRY_RUN returns simulated plans with zero WebBridge calls.
// - Attachment files must be local .pdf/.doc/.docx <= 20MB outside system/credential dirs.

import { readFileSync, statSync } from 'node:fs'
import { basename, extname, resolve, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { saveBase64Png, runBridgeFlow } from './bridge.js'

const ALLOWED_PLATFORMS = {
  boss: { domain: 'zhipin.com', label: 'Boss直聘' },
  job51: { domain: '51job.com', label: '前程无忧 51job' },
  zhilian: { domain: 'zhaopin.com', label: '智联招聘' },
  liepin: { domain: 'liepin.com', label: '猎聘' },
}

const OPEN_URL_DOMAINS = ['zhipin.com', '51job.com', 'zhaopin.com', 'liepin.com']

export const RESUME_FIELD_LABELS = {
  advantages: ['个人优势', '自我评价', '优势亮点', '个人简介', '自我描述', '个人优势描述'],
  expectRole: ['期望职位', '期望岗位', '求职意向'],
  skillsText: ['技能标签', '专业技能', '技能特长'],
}

function unwrapStr(raw) {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    if (typeof raw.result === 'string') return raw.result
    if (typeof raw.result?.value === 'string') return raw.result.value
    if (typeof raw.value === 'string') return raw.value
  }
  return String(raw ?? '')
}

function hostMatches(url, suffix) {
  try { return new URL(url).hostname.toLowerCase().endsWith(suffix) } catch { return false }
}

export function checkAttachmentFile(filePath) {
  const raw = String(filePath ?? '').trim()
  if (!raw) return { ok: false, exists: false, fileName: '', sizeBytes: 0, error: '未配置简历附件路径（在「简历中心」填写 PDF/DOC/DOCX 路径）' }
  const abs = resolve(raw)
  const lower = abs.toLowerCase()
  const ext = extname(abs).toLowerCase()
  const blockedDirs = [`${sep}.ssh${sep}`, `${sep}system32${sep}`, 'windows']
  if (lower.includes('.ssh') || lower.includes('system32') || lower.includes('credentials') || lower.includes('keys.ps1')) {
    return { ok: false, exists: false, fileName: basename(abs), sizeBytes: 0, error: '附件路径不允许指向凭证/密钥/系统目录', filePath: abs }
  }
  if (!['.pdf', '.doc', '.docx'].includes(ext)) {
    return { ok: false, exists: false, fileName: basename(abs), sizeBytes: 0, error: '附件仅支持 .pdf / .doc / .docx 简历文件', filePath: abs }
  }
  try {
    const st = statSync(abs)
    if (!st.isFile()) throw new Error('not a regular file')
    if (st.size <= 0 || st.size > 20 * 1024 * 1024) throw new Error('file size must be between 1B and 20MB')
    void blockedDirs
    return { ok: true, exists: true, fileName: basename(abs), sizeBytes: st.size, filePath: abs, error: '' }
  } catch (e) {
    return { ok: false, exists: false, fileName: basename(abs), sizeBytes: 0, error: `附件文件不可读：${String(e.message || e).slice(0, 100)}`, filePath: abs }
  }
}

function buildLabelFillScript(payloads) {
  const dataLit = JSON.stringify(payloads).replace(/</g, '\\u003c')
  return `(function(){
    var items = ${dataLit};
    function vis(el){ if(!el) return false; var r = el.getBoundingClientRect(); return r.width > 20 && r.height > 10 && el.type !== 'hidden'; }
    function setVal(el, val){
      var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, val); else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    var filled = [], skipped = [];
    items.forEach(function(item){
      if (!item.value) { skipped.push({ field: item.field, reason: '内容为空' }); return; }
      var found = null;
      var labels = Array.from(document.querySelectorAll('label, div, span, p'));
      outer: for (var li = 0; li < labels.length; li++) {
        var lab = labels[li];
        if (!vis(lab)) continue;
        var t = String(lab.innerText || lab.textContent || '').trim().replace(/[*：:\\s]/g, '');
        if (!t || t.length > 20) continue;
        for (var c = 0; c < item.labels.length; c++) {
          if (t.indexOf(item.labels[c]) === -1) continue;
          var scope = lab.closest('.form-item, .resume-item, .item, .form-group, .field, li, section') || lab.parentElement;
          var ctrl = lab.getAttribute('for') ? document.getElementById(lab.getAttribute('for')) : null;
          if (ctrl && vis(ctrl)) { found = ctrl; break outer; }
          if (scope) {
            var cands = Array.from(scope.querySelectorAll('textarea, input[type="text"], input:not([type])')).filter(vis);
            if (cands.length) { found = cands[0]; break outer; }
          }
        }
      }
      if (!found) { skipped.push({ field: item.field, reason: '未按标签唯一定位到输入框，可点「复制」手动粘贴' }); return; }
      if (found.readOnly || found.disabled) { skipped.push({ field: item.field, reason: '目标控件只读或为下拉组件，请手动选择' }); return; }
      found.scrollIntoView({ block: 'center' });
      setVal(found, item.value);
      filled.push({ field: item.field });
    });
    return JSON.stringify({ filled: filled, skipped: skipped });
  })()`
}

export function createBrowserAssist({ bridge, store, screenshotDir, isDryRun, sleep }) {
  const sleepImpl = sleep || (ms => new Promise(r => setTimeout(r, ms)))

  async function chatPrepare({ job, message, selectors = {} }) {
    if (isDryRun()) {
      return { ok: true, simulated: true, heldBeforeSend: true, plannedUrl: job?.url || '', message, steps: ['simulate_open_job', 'simulate_open_chat', 'simulate_fill_chat', 'hold_before_send'] }
    }
    if (!job?.url) throw new Error('岗位缺少 URL，无法打开沟通页')
    const result = await runBridgeFlow({
      bridge,
      job,
      task: { id: `chat-${Date.now()}`, greeting: message },
      selectors,
      screenshotDir,
      shouldStop: () => false,
      sleep: sleepImpl,
    })
    store.appendAudit({ event: 'chat_prepared', actor: 'user', jobId: job.id, detail: { heldBeforeSend: true, greetingFilled: result.greetingFilled } })
    return { ok: true, simulated: false, ...result }
  }

  async function resumeFill({ platformKey, values = {}, fields: customFields = null }) {
    const meta = ALLOWED_PLATFORMS[platformKey]
    if (!meta) throw new Error(`不支持的简历同步平台：${platformKey}`)
    const fields = Array.isArray(customFields)
      ? customFields.slice(0, 12).map(f => ({
          field: String(f.field || '').slice(0, 40),
          label: String(f.label || '').slice(0, 40),
          labels: Array.isArray(f.labels) && f.labels.length ? f.labels.slice(0, 8).map(l => String(l).slice(0, 20)) : (RESUME_FIELD_LABELS[f.field] || [String(f.label || f.field)]),
          value: String(f.value || '').trim().slice(0, 3000),
        })).filter(f => f.field && f.value)
      : ['advantages', 'expectRole', 'skillsText']
          .filter(k => String(values[k] || '').trim())
          .map(k => ({ field: k, label: RESUME_FIELD_LABELS[k][0], labels: RESUME_FIELD_LABELS[k], value: String(values[k]).trim().slice(0, 3000) }))
    if (!fields.length) throw new Error('简历画像中没有可同步的非空字段（请先填写个人优势/技能/期望岗位）')

    if (isDryRun()) {
      return {
        ok: true, simulated: true, heldBeforeSave: true, platform: meta.label,
        plannedFields: fields.map(f => ({ field: f.field, charCount: f.value.length })),
        fields: fields.map(f => ({ field: f.field, label: f.label || f.field, value: f.value, charCount: f.value.length, status: 'simulated', reason: 'DRY_RUN 模拟填入（未触碰浏览器）' })),
        message: 'DRY_RUN 预演完成：未触碰浏览器。下方为各字段模拟填入结果；切到 LIVE 后才会写入浏览器当前简历标签页。',
      }
    }

    // Locate user's currently active browser tab and verify platform domain BEFORE any DOM write.
    await bridge.command('find_tab', { active: true })
    const locRaw = await bridge.command('evaluate', { code: 'location.href' })
    const currentUrl = unwrapStr(locRaw)
    if (!hostMatches(currentUrl, meta.domain)) {
      throw new Error(`安全拦截：当前浏览器激活标签不是「${meta.label}」域名（检测到 ${(currentUrl || '未知').slice(0, 80)}）。请先在浏览器切到该平台的在线简历编辑标签，再点此按钮。`)
    }

    const rawRes = await bridge.command('evaluate', { code: buildLabelFillScript(fields) })
    let parsed = null
    try { parsed = JSON.parse(unwrapStr(rawRes)) } catch { parsed = null }
    const filledList = Array.isArray(parsed?.filled) ? parsed.filled : []
    const skippedList = Array.isArray(parsed?.skipped) ? parsed.skipped : []

    // Attach per-field copyable values to response for convenience.
    const fieldResults = fields.map(f => ({
      field: f.field,
      label: f.label || f.labels[0] || f.field,
      value: f.value,
      status: filledList.some(x => x.field === f.field) ? 'filled' : 'skipped',
      reason: skippedList.find(x => x.field === f.field)?.reason || '',
    }))

    let screenshotPath = ''
    try {
      const shot = await bridge.command('screenshot', { format: 'png' })
      const b64 = shot?.data?.data ?? shot?.data ?? null
      if (typeof b64 === 'string' && b64) screenshotPath = saveBase64Png(b64, screenshotDir, `resume-${Date.now()}`)
    } catch { /* screenshot best-effort */ }

    store.setState('last_resume_shot', screenshotPath ? basename(screenshotPath) : '')
    store.appendAudit({ event: 'resume_fill_prepared', actor: 'user', detail: { platform: platformKey, filledCount: filledList.length, skippedCount: skippedList.length, heldBeforeSave: true } })
    return { ok: true, simulated: false, heldBeforeSave: true, currentUrl, fields: fieldResults, screenshotFile: screenshotPath ? basename(screenshotPath) : '', message: '已填入可见字段并停住，未点击任何「保存/更新/公开」按钮；请核对页面无误后亲自保存。' }
  }

  function readLastResumeScreenshot() {
    const name = String(store.getState('last_resume_shot', '') || '')
    if (!/^resume-[0-9]+\.png$/.test(name)) return null
    return readFileSafe(resolve(screenshotDir, name))
  }

  function openResumePage({ platformKey }) {
    const meta = ALLOWED_PLATFORMS[platformKey]
    if (!meta) throw new Error('不支持的平台')
    // Open platform homepage/search root (resume deep URLs change frequently); user clicks 我的简历 once in their logged-in tab.
    const urls = {
      boss: 'https://www.zhipin.com/web/geek/resume',
      job51: 'https://we.51job.com/pc/search',
      zhilian: 'https://www.zhaopin.com/',
      liepin: 'https://www.liepin.com/',
    }
    return openAllowedUrl(urls[platformKey])
  }

  async function openAllowedUrl(url) {
    const u = new URL(String(url || ''))
    if (u.protocol !== 'https:' || !OPEN_URL_DOMAINS.some(d => u.hostname.toLowerCase() === d || u.hostname.toLowerCase().endsWith('.' + d))) {
      throw new Error('只允许打开四大招聘平台 https 官方域名链接（安全白名单）')
    }
    // Opening an https URL in the user's own default browser is plain navigation (no WebBridge daemon required).
    // DOM automation (resumeFill / chatPrepare) still uses the explicit bridge/CUA channels below.
    try {
      const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', u.toString()], { detached: true, stdio: 'ignore' })
      child.on('error', () => {
        bridge.command('navigate', { url: u.toString(), newTab: true }, undefined, 'dsh-job-hub').catch(() => {})
      })
      child.unref()
      store.appendAudit({ event: 'browser_open_url', actor: 'user', detail: { host: u.hostname, transport: 'system-browser' } })
      return { ok: true, url: u.toString(), transport: 'system-browser' }
    } catch {
      await bridge.command('navigate', { url: u.toString(), newTab: true }, undefined, 'dsh-job-hub')
      store.appendAudit({ event: 'browser_open_url', actor: 'user', detail: { host: u.hostname, transport: 'webbridge-fallback' } })
      return { ok: true, url: u.toString(), transport: 'webbridge-fallback' }
    }
  }

  function openAttachmentFolder(filePath) {
    const info = checkAttachmentFile(filePath)
    if (!info.ok) throw new Error(info.error)
    const child = spawn('explorer.exe', [`/select,${info.filePath}`], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
    store.appendAudit({ event: 'attachment_folder_opened', actor: 'user', detail: { fileName: info.fileName, sizeBytes: info.sizeBytes } })
    return { ok: true, fileName: info.fileName, sizeBytes: info.sizeBytes }
  }

  function readScreenshotBySafeName(name) {
    const base = String(name || '')
    if (!/^(?:(?:chat|resume)-[0-9]+|cua-fill-[a-zA-Z0-9-]+)\.png$/.test(base)) return null
    const root = resolve(screenshotDir)
    const full = resolve(root, base)
    if (!full.startsWith(root + sep)) return null
    return readFileSafe(full)
  }

  return { chatPrepare, resumeFill, readLastResumeScreenshot, readScreenshotBySafeName, openResumePage, openAllowedUrl, openAttachmentFolder }
}

function readFileSafe(path) {
  try { return readFileSync(path) } catch { return null }
}
