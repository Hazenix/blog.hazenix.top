import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { accountLabel, accountsWithChrome, editorInput, writeDraft, helperStatus } from '../src/utils/chromeDrafts.js'

const sample = { taskId: 'test-task', platform: 'zhihu', title: '测试标题', markdown: '首发于[本站](/home)\n\n[toc]\n\n内容[spacer]结尾\n\n```md\n[toc]\n```', remoteId: '2123456789012345678', sourceUrl: 'https://example.org/article/a' }
test('区分助手权限、就绪及其他本机服务，探测不发送后台凭据', async () => {
  for (const [helper, ready, expected] of [
    ['hazenix-chrome-v1', false, 'permission'], ['hazenix-chrome-v1', true, 'ready'],
    ['hazenix-chrome-v1', 'false', 'offline'], ['other', true, 'offline']
  ]) {
    const status = await helperStatus(async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:47823/status')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.referrerPolicy, 'no-referrer')
      assert.equal(init.redirect, 'error')
      return Response.json({ helper, ready })
    })
    assert.equal(status, expected)
  }
})
test('只将实际拦截助手请求的 connect-src 报为策略问题，探测结束后移除监听', async () => {
  const events = new EventTarget()
  const refused = (blockedURI, disposition = 'enforce', effectiveDirective = 'connect-src') => async () => {
    const violation = Object.assign(new Event('securitypolicyviolation'), { blockedURI, disposition, effectiveDirective })
    setTimeout(() => events.dispatchEvent(violation), 0)
    throw new TypeError('Failed to fetch')
  }
  const local = 'http://127.0.0.1:47823'
  assert.equal(await helperStatus(refused(local), events), 'policy')
  assert.equal(await helperStatus(refused(local + '/status'), events), 'policy')
  assert.equal(await helperStatus(refused(local, 'report'), events), 'offline')
  assert.equal(await helperStatus(refused(local, 'enforce', 'img-src'), events), 'offline')
  assert.equal(await helperStatus(refused(local + '0'), events), 'offline')
  assert.equal(await helperStatus(refused('https://example.org'), events), 'offline')
  assert.equal(getEventListeners(events, 'securitypolicyviolation').length, 0)
})

test('助手在线时只切换两个平台，不冒充已验证登录', () => {
  const accounts = { zhihu: { saved: true, connected: false }, juejin: { verified: true } }
  const active = accountsWithChrome(accounts, 'ready')
  assert.equal(active.zhihu.chrome, true)
  assert.equal(active.aliyun.connected, true)
  assert.ok(!active.zhihu.verified)
  assert.deepEqual(active.juejin, accounts.juejin)
  assert.equal(accountsWithChrome(accounts, 'permission').zhihu.connected, false)
  assert.equal(accounts.zhihu.connected, false)
})
test('服务器旧会话不能用来判断 Chrome 是否掉线', () => {
  const expired = { saved: true, connected: false }
  for (const id of ['zhihu', 'aliyun']) {
    assert.equal(accountLabel(id, expired, 'offline'), '本机助手未连接')
    assert.equal(accountLabel(id, expired, 'permission'), '等待 Mac 授权')
    assert.equal(accountLabel(id, expired, 'policy'), '页面安全策略拦截')
    assert.equal(accountLabel(id, expired, 'unsupported'), '服务器会话不可用')
    assert.equal(accountLabel(id, { connected: true, verified: true }, 'offline'), '服务器 · 已验证')
    const next = accountsWithChrome({ [id]: expired }, 'ready')
    assert.equal(accountLabel(id, next[id], 'ready'), '本机 Chrome · 助手就绪')
  }
  assert.equal(accountLabel('csdn', expired, 'permission'), '服务器会话不可用')
  assert.equal(accountLabel('juejin', { unavailable: true, saved: true }, 'offline'), '服务器暂时无法验证')
  assert.equal(accountLabel('weixin', {}, 'offline'), '未授权')
})
test('知乎生成安全富文本，阿里云保留 Markdown 和代码中的目录示例', () => {
  const zhihu = editorInput({ ...sample, markdown: sample.markdown + '\n<script>alert(1)</script>' })
  assert.match(zhihu.body, /href="https:\/\/example.org\/home"/)
  assert.doesNotMatch(zhihu.body, /<script>|spacer/)
  assert.equal(zhihu.remoteId, sample.remoteId)
  const aliyun = editorInput({ ...sample, platform: 'aliyun' })
  assert.equal(aliyun.body.match(/\[toc\]/g).length, 1)
  assert.match(aliyun.body, /内容结尾/)
  assert.match(aliyun.body, /https:\/\/example.org\/home/)
  assert.throws(() => editorInput({ ...sample, platform: 'csdn' }))
})
test('失联、错稿和未确认的回执不能触发服务器重建或假报成功', async () => {
  const offline = async () => { throw new Error('offline') }
  assert.equal(await helperStatus(offline), 'offline')
  for (const fetcher of [offline, async () => Response.json({ state: 'draft', taskId: 'test-task', remoteId: '34' }),
    async () => Response.json({ state: 'draft', taskId: 'old', remoteId: sample.remoteId })]) {
    const receipt = await writeDraft(sample, fetcher)
    assert.equal(receipt.state, 'pending')
  }
  const receipt = await writeDraft(sample, async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:47823/draft')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    return Response.json({ state: 'draft', taskId: sample.taskId, remoteId: sample.remoteId, extra: 'ignored' })
  })
  assert.deepEqual(receipt, { taskId: sample.taskId, state: 'draft', remoteId: sample.remoteId })
})
