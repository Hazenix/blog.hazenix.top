// 在隔离浏览器加载真实构建产物。所有请求在这里终止，不连接线上账号或本机助手。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const dist = fileURLToPath(new URL('../../frontend/dist', import.meta.url))
const origin = 'https://blog.example.org'
const article = { id: 8, status: 0, title: '测试分发', createTime: '2026-01-01' }
const posts = []
const records = new Map()
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL })
try {
  const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (Macintosh) Chrome/140.0.0.0' })
  await page.context().addCookies([{ url: origin, name: 'blog_token', value: randomUUID() }])
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (url.origin === 'http://127.0.0.1:47823') {
      assert.equal(request.headers().authentication, undefined)
      const reply = json => route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': origin } })
      if (path === '/status') return reply({ helper: 'hazenix-chrome-v1', ready: true, platforms: ['zhihu', 'aliyun', 'weixin'] })
      const { platform, taskId } = request.postDataJSON()
      return reply(platform === 'zhihu' ? { taskId, state: 'failed', reason: 'foreground' }
        : { taskId, state: 'draft', remoteId: platform === 'aliyun' ? '222' : '333' })
    }
    if (url.origin !== origin) return route.abort()
    if (path === '/admin/articles') return route.fulfill({ path: dist + '/index.html' })
    if (path.startsWith('/assets/')) return route.fulfill({ path: dist + path })
    if (!path.startsWith('/api/')) return route.abort()
    const reply = data => route.fulfill({ json: { code: '200', data } })
    if (path.endsWith('/userinfo')) return reply({ isAdmin: true, username: 'demo' })
    if (path === '/api/admin/articles') return reply({ records: [article], total: 1 })
    if (path.endsWith('/config')) return reply({ introTemplate: '首发于 {articleUrl}', platformRules: '{}' })
    if (path.endsWith('/accounts')) {
      const server = { loginMode: 'local', connected: true, verified: true }
      return reply({ csdn: server, juejin: server })
    }
    const task = path.match(/\/chrome\/(\w+)(\/result)?$/)
    if (task) {
      const platform = task[1]
      if (task[2]) {
        records.set(platform, { platform, ...request.postDataJSON() })
        return reply(null)
      }
      posts.push(platform)
      // 第一次登记失败，助手还没收到稿件。下次继续必须包含这个平台。
      if (posts.length === 2) return route.fulfill({ json: { code: 'B00001' } })
      return reply({ ...article, platform, taskId: randomUUID(), markdown: '正文', sourceUrl: origin + '/article/8' })
    }
    if (path.endsWith('/distribution/articles/8')) {
      if (request.method() === 'POST') {
        const { platforms } = request.postDataJSON()
        posts.push(platforms)
        for (const platform of platforms) {
          const message = platform === 'csdn' ? '1 张正文图片转存失败' : '草稿已创建'
          records.set(platform, { platform, state: 'draft', remoteId: '111', message })
        }
      }
      return reply([...records.values()])
    }
    return reply({ records: [] })
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await page.goto(origin + '/admin/articles')
  await click('同步')
  await click('一键分发')
  await page.getByText(/知乎、阿里云开发者社区、微信公众号尚未开始/).waitFor({ timeout: 4000 })
  await click('继续分发')
  await page.getByText(/暂停，阿里云开发者社区、微信公众号尚未开始/).waitFor()
  assert.equal(records.get('zhihu').reason, 'foreground')
  assert.deepEqual(posts, [['csdn', 'juejin'], 'zhihu', 'zhihu'])
  await click('继续分发')
  await click('仅重试CSDN')
  await click('取消')
  assert.deepEqual(posts, [['csdn', 'juejin'], 'zhihu', 'zhihu', 'aliyun', 'weixin'])
  assert.equal(records.get('weixin').state, 'draft')
  await click('仅重试CSDN')
  const retry = page.waitForResponse(response => response.request().method() === 'POST' &&
    response.url().endsWith('/distribution/articles/8'))
  await click('继续同步')
  await retry
  assert.deepEqual(posts, [['csdn', 'juejin'], 'zhihu', 'zhihu', 'aliyun', 'weixin', ['csdn']])
  console.log('PASS 登记失败、本机中断、继续分发、取消覆盖、仅重试 CSDN')
} finally {
  await browser.close()
}
