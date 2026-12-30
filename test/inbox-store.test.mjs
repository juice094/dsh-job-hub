import test from 'node:test'
import assert from 'node:assert/strict'
import { createJobStore } from '../store/db.js'

test('platform account CRUD, domain guard and built-in slot protection', () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    const initial = store.listAccounts()
    assert.equal(initial.length, 4)
    assert.ok(store.getAccount('boss')?.isDefault)
    assert.throws(() => store.saveAccount({ platform: 'unknown-plat' }), /不支持的平台/)
    assert.throws(() => store.saveAccount({ platform: 'boss', messageUrl: 'https://evil.example.com/chat' }), /域名/)
    assert.throws(() => store.saveAccount({ platform: 'boss', messageUrl: 'http://zhipin.com.evil.io/chat' }), /域名/)

    const sub = store.saveAccount({ platform: 'boss', label: '主投副号', status: 'online', accountName: '小周' })
    assert.equal(sub.label, '主投副号')
    assert.equal(sub.isDefault, false)
    const updated = store.saveAccount({ id: sub.id, platform: 'boss', label: '主投副号2', note: 'n' })
    assert.equal(updated.label, '主投副号2')
    assert.equal(updated.status, 'online', 'partial label edit must preserve existing status')
    assert.equal(updated.note, 'n')
    assert.throws(() => store.saveAccount({ id: sub.id, platform: 'liepin', label: 'x' }), /不能修改/)
    assert.throws(() => store.deleteAccount('boss'), /不可删除/)
    store.deleteAccount(sub.id)
    assert.equal(store.listAccounts().length, 4)
  } finally {
    store.close()
  }
})

test('inbox upsert dedup, phone masking, job auto-link, manual-link priority and local timeline', () => {
  const store = createJobStore({ dbPath: ':memory:' })
  try {
    store.upsertJobs([
      { platform: '51job', externalId: 'j1', title: 'Java开发工程师', company: '上海某某科技有限公司', url: 'https://we.51job.com/pc/job/123.html', jdText: 'Java' },
    ], { profile: {} })
    const jobId = '51job:j1'

    const payload = {
      accounts: [{ platform: 'job51', status: 'online', unreadCount: 3 }],
      threads: [{
        platform: 'job51', contactName: '王HR', company: '上海某某科技有限公司', jobTitle: 'Java开发工程师',
        lastMessage: '我的电话是13800138000，请回电', lastMessageAt: '10:30', unreadCount: 2,
      }],
    }
    const r1 = store.upsertInbox(payload, { source: 'test' })
    assert.equal(r1.accountsUpserted, 1)
    assert.equal(r1.threadsCreated, 1)
    assert.equal(r1.autoLinked, 1)
    const threadId = r1.threadIds[0]
    const t1 = store.getInboxThread(threadId)
    assert.equal(t1.jobId, jobId)
    assert.equal(t1.lastMessage, '我的电话是138****8000，请回电')
    assert.equal(store.getAccount('job51').status, 'online')
    assert.equal(store.inboxSummary().unreadTotal, 2)
    assert.equal(store.listInboxMessages(threadId).length, 1, 'list preview stored as first bubble')

    const r2 = store.upsertInbox(payload, { source: 'test' })
    assert.equal(r2.threadsCreated, 0)
    assert.equal(r2.threadsUpdated, 1)
    assert.equal(r2.messagesInserted, 0, 're-importing identical preview must not duplicate bubbles')
    assert.equal(store.listInboxMessages(threadId).length, 1)

    // Manual link overrides auto matcher and survives subsequent syncs with ties.
    store.upsertJobs([
      { platform: 'boss', externalId: 'b2', title: 'Java后端工程师', company: '上海某某科技有限公司', jdText: 'Java' },
    ], { profile: {} })
    const manualLink = store.linkInboxThread(threadId, 'boss:b2')
    assert.equal(manualLink.jobId, 'boss:b2')
    assert.equal(manualLink.jobManual, true)
    store.upsertInbox(payload, { source: 'test' })
    assert.equal(store.getInboxThread(threadId).jobId, 'boss:b2', 'manual link is never overwritten by auto sync')

    store.addInboxMessage({ threadId, direction: 'in', content: '约明天下午面试' })
    assert.equal(store.getInboxThread(threadId).lastMessage, '约明天下午面试')
    store.markInboxThreadRead(threadId)
    assert.equal(store.getInboxThread(threadId).unreadCount, 0)
    assert.ok(store.listInboxThreads({ query: '明天下午面试' }).some(t => t.id === threadId))

    // Long message & template-like bodies survive kv_state without 1000-char audit truncation; secrets still redacted.
    const longBody = 'x'.repeat(1600)
    store.setState('long_resume_test', { body: longBody, password: 'should-hide' })
    const back = store.getState('long_resume_test')
    assert.equal(back.body.length, 1600)
    assert.equal(back.password, '[REDACTED]')
  } finally {
    store.close()
  }
})
