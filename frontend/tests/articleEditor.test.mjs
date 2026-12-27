import assert from 'node:assert/strict'
import { test } from 'node:test'
import puppeteer from 'puppeteer'
import { createServer } from 'vite'

const markdown = [
  '# 写作笔记', '', '## 现场编辑', '一段 **重点**、*斜体*、~~删除~~ 和 `inline`，[查看文档](/home)。',
  '', '> 先读再写', '', '- 第一条', '- [x] 任务', '', '1. 步骤', '',
  '```js', '  const answer = 42', '```', '', '![插图](/avatar.webp)', '',
  '| 名称 | 数量 |', '| --- | --- |', '| 茶 | 2 |', '', '[spacer]', '', '结尾'
].join('\n')

async function openEditor(t) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, define: { 'import.meta.env.VITE_API_BASE_URL': '"/api"' } })
  await server.listen()
  t.after(() => server.close())
  const origin = server.resolvedUrls.local[0]
  const browser = await puppeteer.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 980 })
  const errors = []
  page.on('pageerror', e => errors.push(e.stack))
  t.after(() => assert.deepEqual(errors, []))
  await page.setRequestInterception(true)
  const article = { id: 7, title: '测试草稿', categoryId: 1, content: markdown, status: 2 }
  page.on('request', request => {
    const url = request.url()
    if (!url.startsWith(origin)) return request.abort()
    const path = new URL(url).pathname
    if (!path.startsWith('/api/')) return request.continue()
    const fixtures = {
      '/api/user/user/userinfo': { id: 1, isAdmin: true },
      '/api/admin/articles/7': article,
      '/api/admin/articles': { records: [article], total: 1 },
      '/api/admin/categories': { records: [{ id: 1, name: '技术' }] },
      '/api/admin/tags': { records: [] }
    }
    return request.respond({ contentType: 'application/json', body: JSON.stringify({ code: '200', data: fixtures[path] }) })
  })
  await browser.setCookie({ name: 'blog_token', value: 'test', url: origin })
  await page.goto(origin + 'admin/articles/7/edit')
  await page.waitForSelector('[contenteditable=true]', { visible: true })
  return page
}

test('编辑旧稿时单栏显示排版，点击原文可以继续修改', async t => {
  const page = await openEditor(t)
  const body = await page.$('[contenteditable=true]')
  assert.ok(await body.evaluate(node => node.parentElement.clientHeight >= 300), '正文可见')
  assert.equal(await body.evaluate(node => node.innerText.includes('## 现场编辑')), false)
  assert.equal(await body.evaluate(node => node.innerText.includes('**重点**')), false)
  assert.match(await body.evaluate(node => node.innerText), /现场编辑/)
  await page.locator('::-p-text(现场编辑)').click()
  assert.match(await body.evaluate(node => node.innerText), /## 现场编辑/)
  await page.keyboard.press('End')
  await page.keyboard.sendCharacter('体验')
  await page.locator('::-p-text(Markdown 源码)').click()
  assert.match(await body.evaluate(node => node.innerText), /## 现场编辑体验/)
  await page.locator('::-p-text(即时编辑)').click()
  await page.waitForSelector('[contenteditable=true]:focus')
  await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control')
  await page.keyboard.press('z')
  await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control')
  assert.doesNotMatch(await body.evaluate(node => node.innerText), /体验/)
  assert.ok(await body.$('img[alt="插图"]'))
  assert.equal(await body.$eval('table td', cell => cell.textContent), '茶')
  await page.click('[contenteditable=true] table td')
  assert.match(await body.evaluate(node => node.innerText), /\| 茶 \| 2 \|/)
  await page.click('[contenteditable=true] img[alt="插图"]')
  assert.match(await body.evaluate(node => node.innerText), /!\[插图\]\(\/avatar.webp\)/)
})

test('在窄屏写中文，全屏和 Esc 不会丢掉光标或正文', async t => {
  const page = await openEditor(t)
  await page.setViewport({ width: 390, height: 844 })
  await page.evaluate(() => localStorage.setItem('theme', 'dark'))
  await page.goto(new URL('/admin/articles/new', page.url()).href)
  await page.waitForSelector('[aria-label="文章正文"]')
  await page.locator('::-p-text(全屏)').click()
  await page.waitForSelector('[contenteditable=true]:focus')
  await page.keyboard.type('## ')
  const cdp = await page.createCDPSession()
  await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
  await cdp.send('Input.insertText', { text: '中文' })
  await page.keyboard.press('Enter')
  await page.keyboard.type('**')
  await page.keyboard.sendCharacter('重点')
  await page.keyboard.type('** ')
  const text = () => page.$eval('[aria-label="文章正文"]', node => node.innerText)
  assert.match(await text(), /中文/)
  assert.doesNotMatch(await text(), /zhong|##|\*\*/)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[contenteditable=true]:focus')
  await page.keyboard.sendCharacter('续写')
  assert.match(await text(), /重点 续写/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})
