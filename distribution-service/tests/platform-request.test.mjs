import assert from 'node:assert/strict'
import test from 'node:test'
import { checkDraftResult } from '../src/draft-result.mjs'
import { configurePlatformRequests } from '../src/platform-request.mjs'
import { setLoggerConfig } from '../.upstream/packages/core/src/lib/logger.ts'
import { AliyunAdapter } from '../.upstream/packages/core/src/adapters/platforms/aliyun.ts'
import { CSDNAdapter } from '../.upstream/packages/core/src/adapters/platforms/csdn.ts'
import { JuejinAdapter } from '../.upstream/packages/core/src/adapters/platforms/juejin.ts'
import { ZhihuAdapter } from '../.upstream/packages/core/src/adapters/platforms/zhihu.ts'
import { WeixinAdapter } from '../.upstream/packages/core/src/adapters/platforms/weixin.ts'

setLoggerConfig({ enabled: false })

test('知乎再次同步复用原草稿 ID，不调用创建接口', async () => {
  const calls = []
  const runtime = { async fetch(url, options) { calls.push({ url, options }); return new Response(null, { status: 204 }) } }
  configurePlatformRequests(runtime, 'zhihu', '123')
  const created = await runtime.fetch('https://zhuanlan.zhihu.com/api/articles/drafts', { method: 'POST' })
  assert.equal((await created.json()).id, '123')
  assert.equal(calls.length, 0)
  await runtime.fetch('https://zhuanlan.zhihu.com/api/articles/123/draft', { method: 'PATCH' })
  assert.equal(calls.length, 1)
})

test('CSDN 再次同步携带原 ID 和已上传封面', async () => {
  let saved
  const runtime = { async fetch(_url, options) { saved = JSON.parse(options.body); return new Response('{}') } }
  configurePlatformRequests(runtime, 'csdn', '456', 'https://img.example/cover.png', { category: '博客' }, { category: '专栏' })
  await runtime.fetch('https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle', {
    method: 'POST', body: JSON.stringify({ is_new: 1, cover_images: [] })
  })
  assert.equal(saved.id, '456')
  assert.equal(saved.is_new, 0)
  assert.equal(saved.categories, '专栏')
  assert.deepEqual(saved.cover_images, ['https://img.example/cover.png'])
})

test('掘金更新请求不创建新草稿', async () => {
  let calledUrl
  let saved
  const runtime = { async fetch(url, options) {
    calledUrl = url
    saved = JSON.parse(options.body)
    return new Response(JSON.stringify({ err_no: 0, data: {} }))
  } }
  const rules = { categoryId: '7000000000000000001', tagIds: ['7000000000000000002', '7000000000000000003'] }
  configurePlatformRequests(runtime, 'juejin', '789', null, {}, rules)
  const result = await runtime.fetch('https://api.juejin.cn/content_api/v1/article_draft/create', {
    method: 'POST', body: JSON.stringify({ title: '文章' })
  })
  assert.match(calledUrl, /article_draft\/update$/)
  assert.equal(saved.id, '789')
  assert.equal(saved.category_id, rules.categoryId)
  assert.deepEqual(saved.tag_ids, rules.tagIds)
  assert.equal((await result.json()).data.id, '789')
})

test('只在平台确认建稿后记录远端 ID', async () => {
  const created = []
  let accepted = false
  const runtime = { async fetch() {
    return new Response(JSON.stringify(accepted
      ? { err_no: 0, data: { id: 'new-123' } }
      : { err_no: 403, data: { id: 'rejected-123' } }))
  } }
  configurePlatformRequests(runtime, 'juejin', null, null, {}, {}, id => created.push(id))
  const url = 'https://api.juejin.cn/content_api/v1/article_draft/create'
  await runtime.fetch(url, { method: 'POST', body: '{}' })
  assert.deepEqual(created, [])
  accepted = true
  await runtime.fetch(url, { method: 'POST', body: '{}' })
  assert.deepEqual(created, ['new-123'])
})

test('缺少平台状态的建稿响应即使带有稿号也不能关联', async () => {
  for (const [platform, url] of [
    ['csdn', '/mdeditor/saveArticle'], ['juejin', '/article_draft/create'], ['aliyun', '/articleDraft/putDraft']
  ]) {
    const runtime = { async fetch() { return Response.json({ data: { id: '123', aid: 123 } }) } }
    configurePlatformRequests(runtime, platform, null, null, {}, {}, () => assert.fail('不能记录稿号'))
    await assert.rejects(runtime.fetch(url, { method: 'POST', body: '{}' }), /核对草稿箱/)
  }
})

test('CSDN 和掘金更新时只接受原稿号，错号保留原关联并要求核对', async () => {
  for (const adapter of [new CSDNAdapter(), new JuejinAdapter()]) {
    let returnedId = '456'
    const runtime = { async fetch(url, options) {
      if (url.endsWith('/getBaseInfo')) return Response.json({ code: 200, data: { name: '模拟' } })
      if (url.endsWith('/sys/token')) return new Response(null, { headers: { 'x-ware-csrf-token': '0,sample' } })
      assert.match(url, /saveArticle$|article_draft\/update$/)
      assert.equal(JSON.parse(options.body).id, '123')
      return Response.json({ code: 200, err_no: 0, data: { id: returnedId } })
    } }
    await adapter.init(runtime)
    configurePlatformRequests(runtime, adapter.meta.id, '123', null, {}, {}, () => assert.fail('不能记录新稿号'))
    const publish = () => adapter.publish({ title: '模拟', markdown: '正文' }, { draftOnly: true })
    const issue = checkDraftResult(await publish(), '123', 'uploaded')
    assert.equal(issue.state, 'pending')
    assert.equal(issue.remoteId, '123')
    assert.equal(issue.remoteUrl, undefined)
    assert.match(issue.message, /核对/)
    returnedId = 0
    assert.equal(checkDraftResult(await publish(), '123', 'uploaded')?.state, 'pending')
    returnedId = '123'
    assert.equal(checkDraftResult(await publish(), '123', 'uploaded'), null)
  }
})

test('提交后无法解析平台回执时提醒核对，不把明确的业务拒绝当作待处理', () => {
  for (const error of ['Unexpected end of JSON input', '创建草稿失败: 响应不是有效 JSON - <html>', '创建草稿失败: 无效响应']) {
    const result = checkDraftResult({ success: false, error }, undefined, 'none')
    assert.equal(result.state, 'pending')
    assert.match(result.message, /核对/)
  }
  for (const error of ['标题过长', 'JSON 字段格式错误']) {
    assert.equal(checkDraftResult({ success: false, error }, undefined, 'none').state, 'failed')
  }
})

test('阿里云仅向可精确表示的稿号发送更新，不覆盖相邻编号', async () => {
  const sent = []
  const runtime = { async fetch(url, options) {
    if (url.endsWith('/my/user/getUser')) return Response.json({ success: true, data: { uccId: 'demo' } })
    if (url.endsWith('/article/new')) return new Response('GLOBAL_CONFIG = {"csrf_key":"field","csrf_val":"sample"};')
    assert.match(url, /articleDraft\/putDraft\?/)
    sent.push(JSON.parse(options.body).aid)
    return Response.json({ success: true, data: { aid: 123 } })
  } }
  const adapter = new AliyunAdapter()
  await adapter.init(runtime)
  assert.throws(() => configurePlatformRequests(runtime, 'aliyun', '9007199254740993'), /核对/)
  configurePlatformRequests(runtime, 'aliyun', '123')
  const result = await adapter.publish({ title: '模拟', markdown: '正文' }, { draftOnly: true })
  assert.deepEqual(sent, [123])
  assert.equal(checkDraftResult(result, '123', 'none'), null)
})

test('知乎新建回执中的超长数字不能触发正文写入，长字符串稿号原样使用', async () => {
  const updated = []
  const created = []
  const id = '9223372036854775809'
  let response = '{"id":' + id + '}'
  const runtime = { async fetch(url) {
    if (url.endsWith('/api/articles/drafts')) return new Response(response)
    updated.push(url)
    return new Response(null, { status: 204 })
  } }
  const adapter = new ZhihuAdapter()
  await adapter.init(runtime)
  configurePlatformRequests(runtime, 'zhihu', null, null, {}, {}, value => created.push(value))
  const publish = () => adapter.publish({ title: '模拟', html: '<p>正文</p>' }, { draftOnly: true })
  const issue = checkDraftResult(await publish(), null, 'none')
  assert.deepEqual(updated, [])
  assert.deepEqual(created, [])
  assert.equal(issue.state, 'pending')
  assert.match(issue.message, /核对/)
  response = JSON.stringify({ id })
  assert.equal((await publish()).postId, id)
  assert.deepEqual(updated, ['https://zhuanlan.zhihu.com/api/articles/' + id + '/draft'])
  assert.deepEqual(created, [id])
})

test('CSDN 新建成功却缺少稿号时提示核对，不记录稿号或掩盖明确的业务拒绝', async () => {
  const created = []
  let response = { code: 200, data: {} }
  const runtime = { async fetch(url) {
    if (url.endsWith('/getBaseInfo')) return Response.json({ code: 200, data: { name: '模拟' } })
    return Response.json(response)
  } }
  const adapter = new CSDNAdapter()
  await adapter.init(runtime)
  configurePlatformRequests(runtime, 'csdn', null, null, {}, {}, id => created.push(id))
  const publish = async () => checkDraftResult(await adapter.publish({ title: '模拟', markdown: '正文' },
    { draftOnly: true }), null, 'none')
  const issue = await publish()
  assert.equal(issue.state, 'pending')
  assert.match(issue.message, /核对/)
  response = {}
  assert.equal((await publish()).state, 'pending')
  response = { code: 400, message: '标题过长' }
  assert.equal((await publish()).state, 'failed')
  assert.deepEqual(created, [])
})

test('最终回执只接受安全整数或原样的字符串稿号', () => {
  const check = postId => checkDraftResult({ success: true, postId }, null, 'none')
  assert.equal(check(123), null)
  assert.equal(check('9223372036854775809'), null)
  assert.equal(check('draft-123'), null)
  for (const id of [Number.MAX_SAFE_INTEGER + 1, -1, 12.3, ['123'], '0', '000', '-1']) {
    assert.equal(check(id).state, 'pending')
  }
})

async function weixinDraft(response, remoteId) {
  const created = []
  const runtime = { async fetch(url, options) {
    assert.equal(new URL(url).searchParams.get('sub'), remoteId ? 'update' : 'create')
    assert.equal(options.body.get('AppMsgId'), remoteId || '')
    return Response.json(response)
  } }
  const adapter = new WeixinAdapter()
  await adapter.init(runtime)
  adapter.weixinMeta = {}
  configurePlatformRequests(runtime, 'weixin', remoteId, null, {}, {}, id => created.push(id))
  const result = await adapter.publish({ title: '模拟', html: '<p>正文</p>' }, { draftOnly: true })
  return { issue: checkDraftResult(result, remoteId, 'none'), created, result }
}

test('公众号回执的错误码优先于稿号和另一个成功码，保留原错误提示', async () => {
  for (const remoteId of [undefined, '123']) {
    for (const response of [{ ret: 200003, appMsgId: '123' },
      { ret: 0, base_resp: { ret: 200003 }, appMsgId: '123' }, { ret: 200003, base_resp: { ret: 0 } }]) {
      const { issue, created, result } = await weixinDraft(response, remoteId)
      assert.deepEqual(created, [])
      assert.match(result.error, /登录态超时/)
      assert.equal(issue.state, 'needs_auth')
      assert.equal(issue.remoteId, remoteId)
    }
  }
})

test('公众号成功缺号时新建需核对，只有明确更新成功才复用原号', async () => {
  for (const response of [{ ret: 0 }, { base_resp: { ret: 0 } }]) {
    const { issue, created } = await weixinDraft(response)
    assert.equal(issue.state, 'pending')
    assert.deepEqual(created, [])
    assert.equal((await weixinDraft(response, '123')).issue, null)
  }
  for (const response of [{}, { base_resp: {} }]) {
    assert.equal((await weixinDraft(response)).issue.state, 'pending')
    assert.equal((await weixinDraft(response, '123')).issue.state, 'pending')
  }
  assert.deepEqual((await weixinDraft({ appMsgId: '123' })).created, ['123'])
  assert.equal((await weixinDraft({ appMsgId: '123' }, '123')).issue, null)
})

test('公众号成功回执里的无效编号不能写入记录，错号更新保留原号并提醒核对', async () => {
  for (const appMsgId of [0, '0', '-1', Number.MAX_SAFE_INTEGER + 1]) {
    const { issue, created } = await weixinDraft({ ret: 0, appMsgId })
    assert.equal(issue.state, 'pending')
    assert.deepEqual(created, [])
  }
  for (const appMsgId of [0, '0', '456']) {
    const { issue } = await weixinDraft({ ret: 0, appMsgId }, '123')
    assert.equal(issue.state, 'pending')
    assert.equal(issue.remoteId, '123')
  }
})
