import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { request } from 'playwright'
import { createRuntime } from '../src/runtime.mjs'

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
