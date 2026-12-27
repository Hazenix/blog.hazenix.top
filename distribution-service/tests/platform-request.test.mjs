import assert from 'node:assert/strict'
import test from 'node:test'
import { checkDraftResult } from '../src/draft-result.mjs'
import { configurePlatformRequests } from '../src/platform-request.mjs'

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

test('CSDN 和掘金更新时只接受原稿号，错号保留原关联并要求核对', async () => {
  const { setLoggerConfig } = await import('../.upstream/packages/core/src/lib/logger.ts')
  setLoggerConfig({ enabled: false })
  const { CSDNAdapter } = await import('../.upstream/packages/core/src/adapters/platforms/csdn.ts')
  const { JuejinAdapter } = await import('../.upstream/packages/core/src/adapters/platforms/juejin.ts')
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
