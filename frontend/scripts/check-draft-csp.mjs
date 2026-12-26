// 针对实际返回的文档执行发布检查，覆盖从仪表盘通过 SPA 导航到文章管理的场景。
import assert from 'node:assert/strict'

const base = process.argv[2] || 'https://blog.hazenix.top'
const endpoints = ['http://127.0.0.1:47823/draft', 'http://127.0.0.1:47823/status']
for (const path of ['/admin', '/admin/articles', '/', '/home']) {
  const response = await fetch(new URL(path, base), { redirect: 'error', credentials: 'omit' })
  await response.body?.cancel()
  assert.equal(response.status, 200, path)
  const policy = response.headers.get('content-security-policy')
  assert.ok(policy && !policy.includes(','), path + ' 应有一条生效的 CSP')
  const connect = policy.split(';').map(item => item.trim()).filter(item => item.startsWith('connect-src '))
  assert.equal(connect.length, 1, path + ' 应有一个 connect-src')
  const sources = connect[0].split(/\s+/).slice(1)
  assert.ok(sources.includes("'self'") && !sources.some(source => ['*', 'http:'].includes(source)), path)
  const local = sources.filter(source => /127\.0\.0\.1|localhost|\[::1\]/i.test(source)).sort()
  assert.deepEqual(local, path.startsWith('/admin') ? endpoints : [], path + ' 的本机助手访问范围有误')
  console.log(path, 'OK')
}
