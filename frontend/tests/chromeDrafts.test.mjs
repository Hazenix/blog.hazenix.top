import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountsWithChrome, editorInput, writeDraft, helperStatus } from '../src/utils/chromeDrafts.js'

const sample = { taskId: 'test-task', platform: 'zhihu', title: '测试标题', markdown: '首发于[本站](/home)\n\n[toc]\n\n内容[spacer]结尾\n\n```md\n[toc]\n```', remoteId: '2123456789012345678', sourceUrl: 'https://example.org/article/a' }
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
