import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareArticle } from '../src/content.mjs'
import { matchesHeaderRule } from '../src/runtime.mjs'

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII='

test('只移除正文中的留白标记，并保留代码与公式', async () => {
  const original = '# 标题\n\n[spacer]\n\n```text\n[spacer]\n```\n\n$x^2$'
  const result = await prepareArticle({ markdown: original, source: { url: 'https://blog.hazenix.top/article/test' } }, {}, 'csdn')
  assert.equal(result.article.markdown.includes('[spacer]'), false)
  assert.match(result.article.markdown, /x\^2/)
})

test('正文图片先上传，代码围栏中的图片不上传', async () => {
  const uploaded = []
  const adapter = { async uploadImage() { uploaded.push(true); return 'https://example.com/uploaded.png' } }
  const markdown = `![正文](${pixel})\n\n\`\`\`md\n![示例](${pixel})\n\`\`\``
  const result = await prepareArticle({ markdown, source: { url: 'https://blog.hazenix.top/article/test' } }, adapter, 'csdn')
  assert.equal(uploaded.length, 1)
  assert.match(result.article.markdown, /https:\/\/example.com\/uploaded.png/)
  assert.match(result.article.markdown, /\`\`\`md[\s\S]*data:image\/png/)
})

test('Markdown 中的 HTML 图片也先上传', async () => {
  let count = 0
  const adapter = { async uploadImage() { count++; return 'https://example.com/image.png' } }
  const result = await prepareArticle({ markdown: `<img src="${pixel}" alt="图">` }, adapter, 'csdn')
  assert.equal(count, 1)
  assert.match(result.article.markdown, /https:\/\/example.com\/image.png/)
})

test('封面失败单独记录，正文仍可创建草稿', async () => {
  const adapter = { async uploadImageByUrl() { throw new Error('upload failed') } }
  const result = await prepareArticle({ markdown: '正文', cover: pixel }, adapter, 'juejin')
  assert.equal(result.coverStatus, 'failed')
  assert.equal(result.article.cover, undefined)
})

test('公众号公式转为平台图片，不留下原始 LaTeX', async () => {
  const adapter = { async uploadImageByUrl() { return { url: 'https://mmbiz.qpic.cn/formula.png' } } }
  const result = await prepareArticle(
    { markdown: '公式 $x^2$ 和正文' }, adapter, 'weixin', async () => pixel
  )
  assert.match(result.article.html, /mmbiz.qpic.cn\/formula.png/)
  assert.doesNotMatch(result.article.html, /\$x\^2\$/)
})

test('Header 规则只匹配指定平台地址', () => {
  assert.equal(matchesHeaderRule('*://bizapi.csdn.net/*', 'https://bizapi.csdn.net/blog'), true)
  assert.equal(matchesHeaderRule('*://bizapi.csdn.net/*', 'https://evil.example/blog'), false)
})
