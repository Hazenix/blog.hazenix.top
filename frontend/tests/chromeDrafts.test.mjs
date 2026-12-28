import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { accountLabel, accountsWithChrome, editorInput, writeDraft, helperStatus } from '../src/utils/chromeDrafts.js'

const legacy = { state: 'ready', platforms: ['zhihu', 'aliyun'] }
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
    assert.equal(status.state, expected)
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
  assert.equal((await helperStatus(refused(local), events)).state, 'policy')
  assert.equal((await helperStatus(refused(local + '/status'), events)).state, 'policy')
  assert.equal((await helperStatus(refused(local, 'report'), events)).state, 'offline')
  assert.equal((await helperStatus(refused(local, 'enforce', 'img-src'), events)).state, 'offline')
  assert.equal((await helperStatus(refused(local + '0'), events)).state, 'offline')
  assert.equal((await helperStatus(refused('https://example.org'), events)).state, 'offline')
  assert.equal(getEventListeners(events, 'securitypolicyviolation').length, 0)
})

test('公众号无服务器会话时，支持公众号的本机助手可分发，但不冒充已验证登录', async () => {
  const server = { weixin: { saved: false, connected: false, loginMode: 'local' } }
  const helper = await helperStatus(async () => Response.json({
    helper: 'hazenix-chrome-v1', ready: true, platforms: ['weixin', 'zhihu', 'aliyun', 'csdn']
  }))
  const current = accountsWithChrome(server, helper)
  assert.equal(current.weixin.connected, true)
  assert.equal(current.weixin.chrome, true)
  assert.equal(current.weixin.verified, false)
  assert.match(accountLabel('weixin', current.weixin, helper), /本机 Chrome/)
  assert.equal(current.csdn, undefined)
  assert.equal(server.weixin.connected, false)
  const verified = { connected: true, verified: true }
  assert.deepEqual(accountsWithChrome({ weixin: verified }, helper).weixin, verified)
  const old = await helperStatus(async () => Response.json({ helper: 'hazenix-chrome-v1', ready: true }))
  assert.equal(accountsWithChrome(server, old).weixin.connected, false)
  assert.match(accountLabel('weixin', server.weixin, old), /更新/)
})

test('公众号使用富文本，站外链接保留可见地址，清理留白和目录', () => {
  const draft = editorInput({ ...sample, platform: 'weixin', markdown: '[toc]\n\n[示例](/home)[spacer] **正文** [微信](https://mp.weixin.qq.com/s/demo)\n\n<script>1</script>' })
  assert.match(draft.body, /示例（https:\/\/example.org\/home）/)
  assert.match(draft.body, /<strong>正文<\/strong>/)
  assert.match(draft.body, /href="https:\/\/mp.weixin.qq.com\/s\/demo"/)
  assert.doesNotMatch(draft.body, /<script>|spacer|\[toc\]|首发/)
})

test('公众号只去掉每个裸网址的重复后缀，不丢掉后文的引用和图片', () => {
  for (const href of ['https://example.org?x=1&y=2', 'https://example.org/文档', 'https://example.org#topic',
    'https://example.org/a%20b?x=hello%20there']) {
    const input = editorInput({ ...sample, platform: 'weixin', markdown: href })
    assert.equal(input.body.trim(), '<p>' + href.replaceAll('&', '&amp;') + '</p>')
  }
  const url = 'https://example.org/theme'
  const markdown = '官网：' + url + '\n\n再次引用 ' + url + '\n\n![图](/a.png)'
  const body = editorInput({ ...sample, platform: 'weixin', markdown }).body
  assert.equal(body.split(url).length - 1, 2)
  assert.doesNotMatch(body, /<a /)
  assert.match(body, /<img src="https:\/\/example.org\/a.png"/)
  assert.ok(editorInput({ ...sample, platform: 'zhihu', markdown }).body.includes('<a href="' + url + '">'))
})

test('旧版助手在线时只切换两个平台，不冒充已验证登录', () => {
  const accounts = { zhihu: { saved: true, connected: false }, juejin: { verified: true } }
  const active = accountsWithChrome(accounts, legacy)
  assert.equal(active.zhihu.chrome, true)
  assert.equal(active.aliyun.connected, true)
  assert.ok(!active.zhihu.verified)
  assert.deepEqual(active.juejin, accounts.juejin)
  assert.equal(accountsWithChrome(accounts, { state: 'permission' }).zhihu.connected, false)
  assert.equal(accounts.zhihu.connected, false)
})
test('服务器旧会话不能用来判断 Chrome 是否掉线', () => {
  const expired = { saved: true, connected: false }
  for (const id of ['zhihu', 'aliyun']) {
    assert.equal(accountLabel(id, expired, { state: 'offline' }), '本机助手未连接')
    assert.equal(accountLabel(id, expired, { state: 'permission' }), '等待 Mac 授权')
    assert.equal(accountLabel(id, expired, { state: 'policy' }), '页面安全策略拦截')
    assert.equal(accountLabel(id, expired, { state: 'unsupported' }), '服务器会话不可用')
    assert.equal(accountLabel(id, { connected: true, verified: true }, { state: 'offline' }), '服务器 · 已验证')
    const next = accountsWithChrome({ [id]: expired }, legacy)
    assert.equal(accountLabel(id, next[id], legacy), '本机 Chrome · 助手就绪')
  }
  assert.equal(accountLabel('csdn', expired, { state: 'permission' }), '服务器会话不可用')
  assert.equal(accountLabel('juejin', { unavailable: true, saved: true }, { state: 'offline' }), '服务器暂时无法验证')
  assert.equal(accountLabel('weixin', {}, { state: 'offline' }), '本机助手未连接')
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
  assert.equal((await helperStatus(offline)).state, 'offline')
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

test('助手回执只转发已知的失败阶段，兼容旧助手且不透传页面内容', async () => {
  const reply = (reason, state = 'pending') => writeDraft(sample, async () =>
    Response.json({ taskId: sample.taskId, remoteId: sample.remoteId, state, reason }))
  for (const reason of ['foreground', 'permission', 'invalid', 'editor', 'existing', 'title', 'body', 'save', 'readback']) {
    assert.equal((await reply(reason)).reason, reason)
  }
  for (const reason of ['https://example.org', 'constructor', null, undefined, { body: '不应转发' }]) {
    assert.equal((await reply(reason)).reason, undefined)
  }
  assert.equal((await reply('body', 'draft')).reason, undefined)
})
