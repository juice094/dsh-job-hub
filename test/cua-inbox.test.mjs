import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseAccountFromTree, parseInboxListFromTree, parseInboxTime, maskPhoneNumbers,
  extractPageUrl, parseUiaLines, captureInboxViaCua, INBOX_PLATFORM_DEFS,
} from '../lib/cua-inbox.js'

const BOSS_CHAT_TREE = [
  '- [w1] Window "BOSS直聘 - 沟通"',
  '  - [edit] Edit "地址和搜索栏" = "https://www.zhipin.com/web/geek/chat"',
  '  - [nav1] Hyperlink "消息"',
  '  - [nav2] Text "个人中心"',
  '  - [list] List',
  '    - [r1] ListItem',
  '      - [t1] Text "李女士"',
  '      - [t2] Text "上海慧策科技有限公司"',
  '      - [t3] Text "Java后端开发工程师"',
  '      - [t4] Text "10:25"',
  '      - [t5] Text "2"',
  '      - [t6] Text "您好，我们对你的 Spring AI 项目很感兴趣，方便聊聊吗？"',
  '    - [r2] ListItem',
  '      - [t7] Text "张先生"',
  '      - [t8] Text "杭州云智集团"',
  '      - [t9] Text "Agent 应用开发工程师"',
  '      - [t10] Text "昨天"',
  '      - [t11] Text "方便发一下作品集链接吗"',
].join('\n')

test('UIA account status detection distinguishes online, logged-out and risk walls', () => {
  const online = parseAccountFromTree('boss', BOSS_CHAT_TREE)
  assert.equal(online.status, 'online')

  const loggedOut = parseAccountFromTree('boss', '- [1] Text "扫码登录"\n- [2] Button "登录/注册"\n- [3] Text "密码登录"')
  assert.equal(loggedOut.status, 'logged_out')

  const risk = parseAccountFromTree('job51', '- [1] Text "安全验证"\n- [2] Text "请拖动滑块完成验证"')
  assert.equal(risk.status, 'risk')
  assert.ok(risk.reason)

  assert.equal(extractPageUrl(BOSS_CHAT_TREE), 'https://www.zhipin.com/web/geek/chat')
})

test('conversation card parser extracts contact, company, job title, preview, unread and order', () => {
  const now = new Date('2026-12-30T12:00:00+08:00').getTime()
  const threads = parseInboxListFromTree('boss', BOSS_CHAT_TREE, { nowTs: now })
  assert.equal(threads.length, 2)
  assert.equal(threads[0].contactName, '李女士')
  assert.equal(threads[0].company, '上海慧策科技有限公司')
  assert.equal(threads[0].jobTitle, 'Java后端开发工程师')
  assert.equal(threads[0].unreadCount, 2)
  assert.ok(threads[0].lastMessage.includes('Spring AI'))
  assert.equal(threads[0].lastMessageAt, '10:25')
  assert.equal(threads[1].contactName, '张先生')
  assert.equal(threads[1].company, '杭州云智集团')
  assert.equal(threads[1].unreadCount, 0)
  assert.equal(threads[1].lastMessageAt, '昨天')
  assert.ok(threads[0].lastMessageTs > threads[1].lastMessageTs)
})

test('time parsing, phone masking and UIA node tree basics', () => {
  const now = Date.parse('2026-12-30T12:00:00+08:00')
  assert.equal(parseInboxTime('刚刚', now), now)
  assert.equal(parseInboxTime('5分钟前', now), now - 300000)
  assert.equal(parseInboxTime('2小时前', now), now - 7200000)
  assert.equal(parseInboxTime('2026-12-20', now) > 0, true)
  assert.equal(maskPhoneNumbers('联系13800138000'), '联系138****8000')
  assert.ok(parseUiaLines(BOSS_CHAT_TREE).length > 10)
  // Unlabeled Group must NOT get label 'Invoke' from patterns=[...]; literal \uE616 icon font must be stripped.
  const nodes = parseUiaLines('- [g1] Group patterns=["Invoke"]\n  - [t1] Text selectionWritable=true "\\uE616" = "\\uE616"\n  - [b1] Button valueWritable=false "保存" patterns=["Invoke"]')
  assert.equal(nodes[0].label, '')
  assert.equal(nodes[1].label, '', 'PUA icon glyph must be stripped from label')
  assert.equal(nodes[2].label, '保存')
  assert.ok(INBOX_PLATFORM_DEFS.boss.chatUrl.startsWith('https://www.zhipin.com/'))
})

test('captureInboxViaCua never launches a stopped browser (checks listApps first)', async () => {
  let getAppCalled = 0
  const fakeCua = {
    listApps: async () => [{ id: 'MSEdge', displayName: 'Microsoft Edge', isRunning: false }],
    getApp: async () => { getAppCalled += 1; throw new Error('should not launch') },
  }
  const r = await captureInboxViaCua(fakeCua, { mode: 'accounts' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'browser_not_running')
  assert.equal(getAppCalled, 0, 'must not call getApp on stopped Edge')
})
