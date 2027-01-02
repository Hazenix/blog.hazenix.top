import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer'
import { createServer } from 'vite'

const markdown = [
  '# 写作笔记', '', '## 现场编辑', '一段 **重点**、*斜体*、~~删除~~ 和 `inline`，[查看文档](/home)。',
  '', '> 先读再写', '', '- 第一条', '- [x] 任务', '', '1. 步骤', '',
  '```js', '  const answer = 42', '```', '', '![插图](/avatar.webp)', '',
  '| 名称 | 数量 |', '| --- | --- |', '| 茶 | 2 |', '| ![表格内图片](/avatar.webp) | 1 |', '', '[spacer]', '', '结尾'
].join('\n')

async function shortcut(page, key) {
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.down(modifier)
  await page.keyboard.press(key)
  await page.keyboard.up(modifier)
}

let server
let browser
test.before(async () => {
  server = await createServer({
    server: { host: '127.0.0.1' },
    define: { 'import.meta.env.VITE_API_BASE_URL': '"/api"' }
  })
  await server.listen()
  browser = await puppeteer.launch({ headless: true })
})

test.after(async () => {
  await Promise.all([browser?.close(), server?.close()])
})

async function openEditor(t, { path = '7/edit', content = markdown, onRequest } = {}) {
  const origin = server.resolvedUrls.local[0]
  const page = await browser.newPage()
  t.after(() => page.close())
  await page.setViewport({ width: 1440, height: 980 })
  const errors = []
  page.on('pageerror', e => errors.push(e.stack))
  t.after(() => assert.deepEqual(errors, []))
  await page.setRequestInterception(true)
  const article = { id: 7, title: '测试草稿', categoryId: 1, content, status: 2 }
  page.on('request', request => {
    const url = request.url()
    if (!url.startsWith(origin)) return request.abort()
    const path = new URL(url).pathname
    if (!path.startsWith('/api/')) return request.continue()
    if (onRequest?.(request, path)) return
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
  await page.goto(origin + 'admin/articles/' + path, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="文章正文"]', { visible: true })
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
  await shortcut(page, 'z')
  assert.doesNotMatch(await body.evaluate(node => node.innerText), /体验/)
  assert.equal(await body.$$eval('img[alt]', images => images.map(img => img.alt).join()), '插图')
  assert.equal(await body.$eval('table td', cell => cell.textContent), '茶')
  await page.click('[contenteditable=true] table td')
  assert.match(await body.evaluate(node => node.innerText), /\| 茶 \| 2 \|/)
  await page.click('[contenteditable=true] img[alt="插图"]')
  assert.match(await body.evaluate(node => node.innerText), /!\[插图\]\(\/avatar.webp\)/)
})

test('在窄屏写中文，全屏和 Esc 不会丢掉光标或正文', async t => {
  const page = await openEditor(t, { path: 'new' })
  await page.setViewport({ width: 390, height: 844 })
  await page.evaluate(() => localStorage.setItem('theme', 'dark'))
  await page.reload()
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
  assert.doesNotMatch(await text(), /zhong|##/)
  assert.ok(await page.$eval('[aria-label="文章正文"]', node =>
    [...node.querySelectorAll('span')].filter(el => el.textContent === '**').every(el => el.offsetWidth === 0)
  ))
  await page.keyboard.press('Escape')
  await page.waitForSelector('[contenteditable=true]:focus')
  await page.keyboard.sendCharacter('续写')
  await page.locator('::-p-text(Markdown 源码)').click()
  assert.match(await text(), /\*\*重点\*\* 续写/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('旧稿原样保存，业务失败和网络失败都能继续写并重试', async t => {
  let persisted
  const original = markdown.replaceAll('\n', '\r\n')
  const writes = []
  const page = await openEditor(t, {
    content: original,
    onRequest(request, path) {
      if (path !== '/api/admin/articles/7') return false
      if (request.method() === 'GET' && persisted) {
        return request.respond({ contentType: 'application/json', body: JSON.stringify({ code: '200', data: persisted }) })
      }
      if (request.method() !== 'PUT') return false
      writes.push(JSON.parse(request.postData()))
      if (writes.length === 2) return request.abort()
      if (writes.length === 3) persisted = { id: 7, ...writes[2] }
      const response = writes.length === 1 ? { code: '500', msg: '模拟保存失败' } : { code: '200' }
      return request.respond({ contentType: 'application/json', body: JSON.stringify(response) })
    }
  })
  const save = () => page.locator('::-p-text(保存草稿)').click()
  await save()
  await page.waitForSelector('::-p-text(模拟保存失败)', { timeout: 4000 })
  assert.equal(writes[0].content, original)
  assert.equal(writes[0].status, '2')
  await page.locator('::-p-text(结尾)').click()
  await page.keyboard.press('End')
  await page.keyboard.sendCharacter('，继续')
  await save()
  await page.waitForSelector('::-p-text(请重试)', { timeout: 4000 })
  await save()
  await page.waitForSelector('[placeholder="搜索文章标题或内容"]')
  assert.equal(writes.length, 3)
  assert.equal(writes[2].content, original + '，继续')
  const edit = await page.waitForSelector('tr button::-p-text(编辑)', { visible: true })
  await edit.scrollIntoView()
  await page.waitForFunction(button => {
    const rect = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }, {}, edit)
  await edit.click()
  await page.waitForSelector('[role=dialog] [aria-label="文章正文"]')
  await page.locator('::-p-text(全屏)').click()
  await page.waitForSelector('::-p-text(退出全屏)')
  await page.keyboard.press('Escape')
  await page.waitForSelector('::-p-text(退出全屏)', { hidden: true })
  await page.waitForSelector('[role=dialog] [aria-label="文章正文"]')
  assert.match(await page.$eval('[aria-label="文章正文"]', node => node.innerText), /结尾，继续/)
})

test('本地文档导入失败保留旧稿，文件夹图片上传后可预览和修改', async t => {
  const page = await openEditor(t, {
    onRequest(request, path) {
      if (path === '/api/common/upload') {
        return request.respond({ contentType: 'application/json', body: JSON.stringify({ code: '200', data: '/avatar.webp' }) })
      }
    }
  })
  const upload = (folder, md) => page.evaluate((folder, md) => {
    const files = new DataTransfer()
    const add = file => {
      Object.defineProperty(file, 'webkitRelativePath', { value: 'doc/' + file.name })
      files.items.add(file)
    }
    add(new File([md], '文档.md', { type: 'text/markdown' }))
    if (folder) add(new File(['test'], '示意.png', { type: 'image/png' }))
    const input = document.querySelector(folder ? '[webkitdirectory]' : '[accept*=".md"]')
    input.files = files.files
    input.dispatchEvent(new Event('change'))
  }, folder, md)
  const source = '# 导入正文\n\n![新图](示意.png)\n\n尾段'
  await upload(false, source)
  await page.waitForSelector('::-p-text(当前编辑内容已保留)')
  await page.waitForSelector('::-p-text(现场编辑)')
  await upload(true, source)
  await page.waitForSelector('[aria-label="文章正文"] img[alt="新图"]', { visible: true })
  await page.locator('::-p-text(Markdown 源码)').click()
  assert.match(await page.$eval('[aria-label="文章正文"]', node => node.innerText), /!\[新图\]\(\/avatar.webp\)/)
  await upload(false, '# 第二篇\n\n**新正文**\n\n尾段')
  await page.waitForSelector('::-p-text(第二篇)')
  await page.locator('::-p-text(即时编辑)').click()
  assert.doesNotMatch(await page.$eval('[aria-label="文章正文"]', node => node.innerText), /\*\*|导入正文/)
})

test('从链接两侧删除空格时保留链接标记', async t => {
  const page = await openEditor(t, { content: '引用 [文档](/home) 这边' })
  const body = await page.$('[aria-label="文章正文"]')
  await body.focus()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => getSelection().anchorNode?.textContent === ' 这边' && getSelection().anchorOffset === 1)
  await page.keyboard.press('Backspace')
  await page.waitForFunction(() => document.querySelector('[aria-label="文章正文"]').textContent.endsWith(')这边'))
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => getSelection().anchorNode?.textContent === '引用 ' && getSelection().anchorOffset === 2)
  await page.keyboard.press('Delete')
  await page.locator('::-p-text(Markdown 源码)').click()
  assert.equal(await body.evaluate(node => node.innerText), '引用[文档](/home)这边')
})

test('拖入非图片或空图片时保留原选区', async t => {
  const page = await openEditor(t, { content: '不要替换选区' })
  const body = await page.$('[aria-label="文章正文"]')
  await body.focus()
  await shortcut(page, 'a')
  await page.waitForFunction(() => getSelection().toString() === '不要替换选区')
  for (const type of ['text/plain', 'image/png']) {
    await body.evaluate((node, type) => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([], 'empty', { type }))
      node.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    }, type)
    assert.equal(await page.evaluate(() => getSelection().toString()), '不要替换选区')
  }
  await page.waitForSelector('::-p-text(图片文件为空)')
})

test('光标在段首，把图片拖到段尾，上传期间全选正文也不改变落点', async t => {
  let upload
  const page = await openEditor(t, {
    content: '这一段必须保留',
    onRequest(request, path) {
      if (path !== '/api/common/upload') return false
      upload = request
      return true
    }
  })
  const body = await page.$('[aria-label="文章正文"]')
  await body.focus()
  await page.keyboard.press('Home')
  const started = page.waitForRequest(req => req.url().endsWith('/api/common/upload'))
  const point = await body.evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node.firstElementChild)
    const { right, top, height } = range.getBoundingClientRect()
    return { x: right - 1, y: top + height / 2 }
  })
  const session = await page.createCDPSession()
  const file = fileURLToPath(new URL('../public/avatar.webp', import.meta.url))
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await session.send('Input.dispatchDragEvent', {
      type, ...point, data: { items: [], files: [file], dragOperationsMask: 1 }
    })
  }
  await started
  await shortcut(page, 'a')
  await page.waitForFunction(() => getSelection().toString() === '这一段必须保留')
  await upload.respond({ contentType: 'application/json', body: JSON.stringify({ code: '200', data: '/avatar.webp' }) })
  await page.waitForSelector('[aria-label="文章正文"] img[alt="avatar.webp"]')
  await page.locator('::-p-text(Markdown 源码)').click()
  assert.equal(await body.evaluate(node => node.innerText), '这一段必须保留![avatar.webp](/avatar.webp)')
})

test('工具栏加粗选区后，发布按钮提交 Markdown 和发布状态', async t => {
  const page = await openEditor(t, { content: '工具栏测试' })
  const body = await page.$('[aria-label="文章正文"]')
  await body.focus()
  await shortcut(page, 'a')
  await page.waitForFunction(() => getSelection().toString() === '工具栏测试')
  await page.locator('button[aria-label="加粗"]').click()
  const write = page.waitForRequest(request => request.method() === 'PUT')
  await page.locator('::-p-text(发布文章)').click()
  const article = JSON.parse((await write).postData())
  assert.equal(article.status, '0')
  assert.equal(article.content, '**工具栏测试**')
})
