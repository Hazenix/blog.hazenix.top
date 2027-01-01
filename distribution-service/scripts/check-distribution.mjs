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
const helperPlatforms = ['zhihu', 'aliyun', 'weixin']
const xDrafts = []
const xId = '2123456789012345678'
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
      if (path === '/status') return reply({ helper: 'hazenix-chrome-v1', ready: true, platforms: helperPlatforms })
      const draft = request.postDataJSON()
      const { platform, taskId } = draft
      if (platform === 'x') {
        xDrafts.push(draft)
        return reply(xDrafts.length === 1 ? { taskId, state: 'pending', reason: 'readback' }
          : { taskId, state: 'draft', remoteId: xId })
      }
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
      return reply({ csdn: server, juejin: server, x: server })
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
      return reply({ ...article, platform, taskId: randomUUID(), remoteId: records.get(platform)?.remoteId, markdown: '正文', sourceUrl: origin + '/article/8' })
    }
    if (path.endsWith('/distribution/articles/8')) {
      if (request.method() === 'POST') {
        const { platforms } = request.postDataJSON()
        assert.ok(!platforms.includes('x'))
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

  const results = page.getByRole('heading', { name: '各平台结果' }).locator('..')
  async function checkRow(name, href, retry) {
    const row = results.locator(':scope > div').filter({ has: page.getByText(name, { exact: true }) })
    await row.waitFor({ timeout: 4000 })
    assert.deepEqual(await row.locator('a').evaluateAll(links => links.map(link => link.href)), [href], name)
    assert.equal(await row.getByRole('button', { name: /仅重试/ }).count(), retry ? 1 : 0, name)
  }
  await click('关闭')
  records.set('zhihu', { platform: 'zhihu', state: 'failed', message: '本机助手未能填写草稿' })
  records.set('aliyun', { platform: 'aliyun', state: 'pending', message: '本机 Chrome 未确认保存结果', coverStatus: 'failed' })
  records.set('weixin', { platform: 'weixin', state: 'failed', message: '未找到编辑器' })
  await click('同步')
  await checkRow('知乎', 'https://www.zhihu.com/creator/manage/creation/draft?type=article', true)
  await checkRow('阿里云开发者社区', 'https://developer.aliyun.com/article/new', true)
  await checkRow('微信公众号', 'https://mp.weixin.qq.com/', true)
  assert.equal(await results.getByText(/封面/).count(), 0)
  assert.equal(await page.getByRole('checkbox', { name: '掘金' }).isChecked(), false)
  assert.equal(await page.getByRole('checkbox', { name: '知乎' }).isChecked(), true)

  await click('关闭')
  const id = '9223372036854775809'
  records.set('zhihu', { platform: 'zhihu', state: 'draft', remoteId: id, coverStatus: 'failed' })
  records.set('aliyun', { platform: 'aliyun', state: 'running', remoteId: '222' })
  await click('同步')
  await checkRow('知乎', 'https://zhuanlan.zhihu.com/p/' + id + '/edit', false)
  await checkRow('阿里云开发者社区', 'https://developer.aliyun.com/article/new?edit=222', false)
  await results.getByText('处理中').waitFor()
  records.set('aliyun', { platform: 'aliyun', state: 'draft', remoteId: '222', coverStatus: 'unsupported', message: '草稿已更新' })
  await results.getByText('草稿已更新').waitFor({ timeout: 6500 })
  await checkRow('阿里云开发者社区', 'https://developer.aliyun.com/article/new?edit=222', false)
  assert.equal(await page.getByRole('checkbox', { name: '阿里云开发者社区' }).isChecked(), false)
  assert.equal(await results.getByText(/封面可在平台补充/).count(), 2)
  await click('关闭')
  records.set('aliyun', { platform: 'aliyun', state: 'draft', remoteUrl: 'https://developer.aliyun.com/article/new?edit=222' })
  await click('同步')
  await checkRow('阿里云开发者社区', 'https://developer.aliyun.com/article/new?edit=222', false)
  await page.getByText('阿里云开发者社区', { exact: true }).first().click()
  await click('一键分发')
  await page.getByText(/以免重复建稿/).waitFor({ timeout: 3000 })
  await click('取消')
  await click('关闭')

  records.set('weixin', { platform: 'weixin', state: 'draft', remoteId: '333' })
  await click('同步')
  const xName = 'X（长文章）'
  const xCheckbox = page.getByRole('checkbox', { name: xName })
  await page.getByText('请更新本机助手').waitFor()
  assert.ok(await xCheckbox.isDisabled())
  helperPlatforms.push('x')
  await click('刷新连接状态')
  await page.getByText(xName, { exact: true }).click()
  const count = posts.length
  helperPlatforms.pop()
  await click('一键分发')
  await page.getByText(/本机助手暂不可用/).waitFor()
  assert.equal(posts.length, count)
  assert.ok(await xCheckbox.isDisabled())
  await click('关闭')
  helperPlatforms.push('x')
  await click('同步')
  assert.equal(await xCheckbox.isChecked(), false)
  await page.getByText(xName, { exact: true }).click()
  await click('一键分发')
  await checkRow(xName, 'https://x.com/compose/articles', true)
  await click('仅重试' + xName)
  await page.getByText(/以免重复建稿/).waitFor()
  await click('继续同步')
  const xUrl = 'https://x.com/compose/articles/edit/' + xId
  await results.locator(`a[href="${xUrl}"]`).waitFor()
  await checkRow(xName, xUrl, false)
  await page.getByText(xName, { exact: true }).first().click()
  await click('更新所选平台')
  await page.getByText(/覆盖已有稿件/).waitFor()
  const updated = page.waitForResponse(response => response.url().endsWith('/chrome/x/result'))
  await click('继续同步')
  await updated
  assert.deepEqual(posts.slice(count), ['x', 'x', 'x'])
  assert.deepEqual(xDrafts.map(draft => draft.remoteId), [undefined, undefined, xId])
  assert.ok(xDrafts.every(draft => draft.body.includes('<p>正文</p>')))
  await click('关闭')
  console.log('PASS X 仅用本机助手、旧版或失联不回退、无稿号核对后重试、按原号更新')

  article.status = 1
  await page.reload()
  await click('分发记录')
  await checkRow(xName, xUrl, false)
  await checkRow('知乎', 'https://zhuanlan.zhihu.com/p/' + id + '/edit', false)
  await checkRow('微信公众号', 'https://mp.weixin.qq.com/', false)
  assert.equal(await results.getByRole('button', { name: /仅重试/ }).count(), 0)
  console.log('PASS 无稿号平台入口、重开按原号直达、封面异常不重试、只读分发记录')
} finally {
  await browser.close()
}
