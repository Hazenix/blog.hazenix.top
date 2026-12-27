import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { request } from 'playwright'
import { createRuntime } from '../src/runtime.mjs'
import { hasUsableSession, markSessionExpired, renewSessions, sessionVersion, verifySavedSession } from '../src/session.mjs'
import { checkPublishingSession, safeMessage } from '../src/draft-result.mjs'
import { juejinOptions } from '../src/juejin-options.mjs'

test('CSDN 检查登录时仅提取编辑器专栏名称，原响应仍可供适配器读取', async () => {
  const options = {}
  const data = { categorys: ['开发工具', null, '阅读'], nickname: '模拟账号' }
  const runtime = { fetch: async () => Response.json({ code: 200, data }) }
  const adapter = { async checkAuth() {
    const result = await (await runtime.fetch()).json()
    return { isAuthenticated: result.code === 200 && !!result.data.nickname }
  } }
  assert.equal(await checkPublishingSession('csdn', adapter, runtime, options), null)
  assert.deepEqual(options, { columns: ['开发工具', '阅读'] })
})

test('掘金选项保留长 ID 和搜索别名，单个接口失败不丢失另一个列表', async () => {
  const category = { category_id: '7000000000000000001', category_name: '后端' }
  const tag = { tag_id: '7000000000000000002', tag: { tag_name: 'Vue.js ', tag_alias: 'Vue' }, user_interact: {} }
  const get = async () => Response.json({ err_no: 0, data: [category] })
  const unavailable = () => Promise.reject(new Error('timeout'))
  const partial = await juejinOptions((url, init) => init.method ? unavailable() : get())
  assert.deepEqual(partial.categories, [{ value: category.category_id, label: '后端' }])
  assert.equal(partial.tags, undefined)
  let requests = 0
  const complete = await juejinOptions((url, init) => {
    if (!init.method) return get()
    return ++requests === 1 ? unavailable() : Response.json({ err_no: 0, data: [tag, { ...tag, tag_id: 1 }] })
  })
  assert.equal(requests, 2)
  assert.deepEqual(complete.tags, [{ value: tag.tag_id, label: 'Vue.js', alias: 'Vue' }])
  assert.equal(await juejinOptions(() => assert.fail('不重复请求已缓存的选项')), complete)
})

test('登录失效后不再默认选中，重新导入后恢复，旧请求不能禁用新会话', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'distribution-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'sample.enc')
  assert.equal(hasUsableSession(path), false)
  await writeFile(path, 'first')
  const original = sessionVersion(path)
  assert.equal(hasUsableSession(path), true)
  await markSessionExpired(path, original)
  assert.equal(hasUsableSession(path), false)
  await writeFile(path + '.new', 'second')
  await rename(path + '.new', path)
  await markSessionExpired(path, original)
  assert.equal(hasUsableSession(path), true)
})

test('刷新区分未授权、平台拒绝和临时异常，原会话恢复后可直接继续分发', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'distribution-check-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'sample.enc')
  const success = t.mock.fn(async () => null)
  assert.deepEqual(await verifySavedSession(path, success), { saved: false, connected: false })
  assert.equal(success.mock.callCount(), 0)
  await writeFile(path, 'sample')
  assert.deepEqual(await verifySavedSession(path, async () => ({ state: 'needs_auth' })),
    { saved: true, connected: false })
  assert.deepEqual(await verifySavedSession(path, async () => { throw new Error('timeout') }),
    { saved: true, connected: false, unavailable: true })
  assert.deepEqual(await verifySavedSession(path, success), { saved: true, connected: true, verified: true })
  assert.equal(hasUsableSession(path), true)
  assert.deepEqual(await verifySavedSession(path, async () => ({ state: 'failed' })),
    { saved: true, connected: true, unavailable: true })
})

test('阿里云适配器吞掉网络错误时，不把超时、服务异常或空响应误报为登录失效', async () => {
  const { AliyunAdapter } = await import('../.upstream/packages/core/src/adapters/platforms/aliyun.ts')
  for (const [fetch, state] of [
    [async () => { throw new Error('Timeout') }, 'failed'],
    [async () => new Response('gateway error', { status: 502 }), 'failed'],
    [async () => new Response(''), 'failed'],
    [async () => new Response('', { status: 401 }), 'needs_auth'],
    [async () => Response.json({ success: true, data: { uccId: 'sample' } }), undefined],
  ]) {
    const adapter = new AliyunAdapter()
    const runtime = { ...createRuntime({}), fetch }
    await adapter.init(runtime)
    const result = await checkPublishingSession('aliyun', adapter, runtime)
    assert.equal(result?.state, state)
    assert.equal(runtime.fetch, fetch)
  }
})

test('多个 Set-Cookie 留在会话中，不传给适配器，保留掘金要求的 CSRF 响应头', async () => {
  const server = createServer((incoming, response) => {
    response.writeHead(200, { 'Set-Cookie': ['first=one; Path=/', 'second=two; Path=/'], 'x-ware-csrf-token': 'sample' })
    response.end('ok')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const context = await request.newContext()
  try {
    const runtime = createRuntime(context)
    const response = await runtime.fetch('http://127.0.0.1:' + server.address().port)
    assert.equal(response.headers.get('set-cookie'), null)
    assert.equal(response.headers.get('x-ware-csrf-token'), 'sample')
    assert.equal(await runtime.getCookie('127.0.0.1', 'second'), 'two')
    assert.equal(await response.text(), 'ok')
  } finally {
    await context.dispose()
    await new Promise(resolve => server.close(resolve))
  }
})

test('异常信息隐藏多行会话头、授权信息和签名参数', () => {
  for (const message of ['Headers.append: "csrf_session_id=example\nother=value" is an invalid header value.',
    'Authorization: Bearer example', 'request failed\n  - Cookie: other=example', 'error https://example.com/upload?signature=example']) {
    assert.doesNotMatch(safeMessage(message), /example|other=value/)
  }
  assert.equal(safeMessage('HTTP 500\ntrace'), 'HTTP 500')
})

test('HTTP 发布会话沿用登录 Cookie，无需启动 Chromium', async () => {
  const server = createServer((incoming, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end(incoming.headers.cookie || '')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const context = await request.newContext({
    storageState: {
      cookies: [{ name: 'session', value: 'test-value', domain: '127.0.0.1', path: '/', expires: -1,
        httpOnly: true, secure: false, sameSite: 'Lax' }],
      origins: [],
    },
  })
  try {
    const runtime = createRuntime(context)
    const response = await runtime.fetch(`http://127.0.0.1:${server.address().port}/`)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'session=test-value')
    assert.equal(await runtime.getCookie('127.0.0.1', 'session'), 'test-value')
  } finally {
    await context.dispose()
    await new Promise(resolve => server.close(resolve))
  }
})

test('校验成功才持久化平台更新，同期重新授权时忽略旧响应', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'distribution-renew-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'sample.enc')
  await writeFile(path, 'initial')
  const persist = t.mock.fn(async () => { await writeFile(path + '.new', 'renewed'); await rename(path + '.new', path) })
  const status = await verifySavedSession(path, async () => null, persist)
  assert.equal(status.verified, true)
  assert.equal(persist.mock.callCount(), 1)
  await verifySavedSession(path, async () => ({ state: 'failed' }), persist)
  await verifySavedSession(path, async () => ({ state: 'needs_auth' }), persist)
  await verifySavedSession(path, async () => {
    await writeFile(path + '.new', 'new login')
    await rename(path + '.new', path)
    return null
  }, persist)
  assert.equal(persist.mock.callCount(), 1)
  assert.equal(hasUsableSession(path), true)
})

test('定时校验跳过失效账号，逐个检查，单个平台不可用不阻断其余账号', async () => {
  const events = []
  await renewSessions(['expired', 'busy', 'first', 'last'], name => ['first', 'last'].includes(name), async name => {
    events.push(name)
    await Promise.resolve()
    events.push(name + '-done')
    if (name === 'first') return { unavailable: true }
  })
  assert.deepEqual(events, ['first', 'first-done', 'last', 'last-done'])
})
