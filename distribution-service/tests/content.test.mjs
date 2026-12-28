import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareArticle } from '../src/content.mjs'
import { checkDraftResult, draftFailure } from '../src/draft-result.mjs'
import { keepExternalLinkText } from '../src/wechat-links.mjs'
import { createRuntime, matchesHeaderRule } from '../src/runtime.mjs'
import { CSDNAdapter } from '../.upstream/packages/core/src/adapters/platforms/csdn.ts'
import { ZhihuAdapter } from '../.upstream/packages/core/src/adapters/platforms/zhihu.ts'
import { AliyunAdapter } from '../.upstream/packages/core/src/adapters/platforms/aliyun.ts'
import { setLoggerConfig } from '../.upstream/packages/core/src/lib/logger.ts'

setLoggerConfig({ enabled: false })
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII='

test('只移除正文中的留白标记，并保留代码与公式', async () => {
  const original = '# 标题\n\n[spacer]\n\n```text\n[spacer]\n```\n\n$x^2$'
  const result = await prepareArticle({ markdown: original, source: { url: 'https://blog.hazenix.top/article/test' } }, {}, 'csdn')
  assert.equal(result.article.markdown.includes('[spacer]'), false)
  assert.match(result.article.markdown, /x\^2/)
})

test('外部分发移除独立目录指令，保留代码示例和普通链接', async () => {
  const markdown = ['[toc]', '# 标题', '~~~md\n[toc]\n~~~', '[TOC](https://example.org)', '结尾'].join('\n\n')
  const { article } = await prepareArticle({ markdown }, {}, 'zhihu')
  assert.doesNotMatch(article.html, /<p>\[toc\]/i)
  assert.match(article.html, /<code[^>]*>\[toc\]/)
  assert.ok(article.html.includes('href="https://example.org"'))
  assert.match(article.html, /结尾/)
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

test('引用图片、行内图片和 HTML 懒加载图片复用同一次上传，代码和链接保留', async () => {
  let uploads = 0
  const hosted = 'https://example.org/hosted.png'
  const adapter = {
    async uploadImage() { uploads++; return hosted },
    async uploadArticleImage() { throw new Error('阿里云不应重复上传') },
  }
  const markdown = [
    '![图一][ref]', '![图二](' + pixel + ')', '[ref]: ' + pixel,
    '<img data-src="' + pixel + '" srcset="old.png 2x">',
    '<a href="/home">博客</a>', '[前文](./98)', '[目录](#目录)',
    '```md\n![示例][ref]\n```', '末尾',
  ].join('\n\n')
  const { article } = await prepareArticle({ markdown, source: { url: 'https://example.com/article/99' } }, adapter, 'aliyun')
  assert.equal(uploads, 1)
  assert.equal((article.html.match(/hosted\.png/g) || []).length, 3)
  assert.doesNotMatch(article.markdown, /data:image|old\.png/)
  assert.ok(article.html.includes('<a href="https://example.com/home">博客</a>'))
  assert.ok(article.html.includes('href="https://example.com/article/98"'))
  assert.ok(article.html.includes('href="#目录"') || article.html.includes('href="#%E7%9B%AE%E5%BD%95"'))
  assert.ok(article.markdown.includes('![示例][ref]'))
  assert.ok(article.markdown.trimEnd().endsWith('末尾'))
  assert.equal(await adapter.uploadArticleImage(hosted), hosted)
  await assert.rejects(adapter.uploadArticleImage('https://example.org/unprocessed.png'), /尚未转存/)
})

test('公众号保留相对链接的完整目标，图片与普通链接共用的定义仍然有效', async () => {
  const adapter = { async uploadImage() { return 'https://example.org/converted.png' } }
  const markdown = '![图][a]\n\n[原图][a]\n\n[a]: ' + pixel + '\n\n[前文][post]\n\n[post]: /article/42'
  const { article } = await prepareArticle({ markdown, source: { url: 'https://example.org/article/43' } }, adapter, 'weixin')
  assert.ok(article.html.includes('converted.png'))
  assert.ok(article.html.includes('<a href="' + pixel + '">原图</a>'))
  assert.ok(keepExternalLinkText(article.html).includes('前文（https://example.org/article/42）'))
})

test('公众号服务端保留裸网址原有的查询参数、中文路径与片段', async () => {
  const urls = ['https://example.org?x=1&y=2', 'https://example.org/文档', 'https://example.org#topic',
    'https://example.org/a%20b?x=hello%20there']
  const { article } = await prepareArticle({ markdown: urls.join('\n\n') }, {}, 'weixin')
  const expected = urls.map(url => '<p>' + url.replaceAll('&', '&amp;') + '</p>').join('\n')
  assert.equal(keepExternalLinkText(article.html).trim(), expected)
})

test('转存失败保留可访问的原图并提示，不能跳过下载校验或公众号素材要求', async t => {
  const source = 'https://93.184.216.34/image.png'
  const markdown = '![正文](' + source + ')\n\n![同图](' + source + ')\n\n结尾'
  const download = t.mock.method(globalThis, 'fetch', async () =>
    new Response('test', { headers: { 'content-type': 'image/png' } }))
  const adapter = { async uploadImage() { throw new Error('Unexpected end of JSON input') } }
  const result = await prepareArticle({ markdown }, adapter, 'csdn')
  assert.equal(result.linkedImages, 1)
  assert.equal(download.mock.callCount(), 1)
  assert.ok(result.article.markdown.includes(source))
  assert.ok(result.article.markdown.includes('结尾'))
  await assert.rejects(prepareArticle({ markdown }, adapter, 'weixin'), /JSON/)
  await assert.rejects(prepareArticle({ markdown: '![图](https://127.0.0.1/image.png)' }, adapter, 'csdn'), /内网/)
  await assert.rejects(prepareArticle({ markdown: '![图](' + pixel + ')' }, adapter, 'csdn'), /JSON/)
})

test('知乎和阿里云跳过失效封面，仍能保存完整正文并确认稿号', async t => {
  const download = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  const cover = 'https://93.184.216.34/missing.png'
  for (const adapter of [new ZhihuAdapter(), new AliyunAdapter()]) {
    const upload = t.mock.fn()
    adapter.uploadImage = adapter.uploadImageByUrl = upload
    let saved
    await adapter.init({ async fetch(url, options) {
      if (url.endsWith('/my/user/getUser')) return Response.json({ success: true, data: { uccId: 'demo' } })
      if (url.endsWith('/article/new')) return new Response('GLOBAL_CONFIG = {"csrf_key":"field","csrf_val":"sample"};')
      if (url.endsWith('/api/articles/drafts')) return Response.json({ id: '123' })
      assert.match(url, /\/articles\/123\/draft$|\/articleDraft\/putDraft\?/)
      saved = JSON.parse(options.body)
      return Response.json({ success: true, data: { aid: 123 } })
    } })
    const input = { title: '模拟', markdown: '正文开始\n\n正文结束', cover }
    const { article, coverStatus } = await prepareArticle(input, adapter, adapter.meta.id)
    const result = await adapter.publish(article, { draftOnly: true })
    assert.equal(download.mock.callCount(), 0)
    assert.equal(upload.mock.callCount(), 0)
    assert.equal(coverStatus, 'unsupported')
    assert.match(saved.content, /正文开始[\s\S]*正文结束/)
    assert.ok(!JSON.stringify(saved).includes(cover))
    assert.equal(result.postId, '123')
    assert.equal(checkDraftResult(result, '123', coverStatus), null)
  }
})

test('封面失败单独记录，正文仍可创建草稿', async () => {
  const adapter = { async uploadImage() { throw new Error('upload failed') } }
  const result = await prepareArticle({ markdown: '正文', cover: pixel }, adapter, 'juejin')
  assert.equal(result.coverStatus, 'failed')
  assert.equal(result.article.cover, undefined)
})

test('掘金封面使用二进制上传，保存时复用结果，拒绝原样返回的 data URI', async () => {
  for (const url of ['https://example.com/cover.png', pixel]) {
    const adapter = {
      async uploadImage() { return url },
      async uploadImageByUrl() { throw new Error('不应重复上传封面') },
    }
    const result = await prepareArticle({ markdown: '正文', cover: pixel }, adapter, 'juejin')
    if (url === pixel) {
      assert.equal(result.coverStatus, 'failed')
      assert.equal(result.article.cover, undefined)
    } else {
      assert.equal(result.coverStatus, 'uploaded')
      assert.equal((await adapter.uploadImageByUrl(result.article.cover)).url, url)
    }
  }
})

test('公众号只有 CDN 地址没有 fileid 时封面未成功，平台拒绝无封面稿件时待处理', async () => {
  const adapter = { async uploadImageByUrl() { return { url: 'https://mmbiz.qpic.cn/cover.png' } } }
  const result = await prepareArticle({ markdown: '正文', cover: pixel }, adapter, 'weixin')
  assert.equal(result.coverStatus, 'failed')
  assert.equal(result.article.markdown, '正文')
  const failure = draftFailure('请上传封面', undefined, result.coverStatus)
  assert.equal(failure.state, 'pending')
  assert.match(failure.message, /未创建稿件/)
  assert.doesNotMatch(draftFailure('封面必填', '123', 'failed').message, /未创建稿件/)
})

test('验证码与超时分开处理，保留现有稿件编号', () => {
  const challenge = draftFailure('请输入验证码', '456', 'uploaded')
  assert.equal(challenge.state, 'needs_auth')
  assert.equal(challenge.remoteId, '456')
  assert.equal(draftFailure('Timeout 60000ms exceeded', undefined, 'none').state, 'pending')
  assert.equal(draftFailure('标题过长', undefined, 'none').state, 'failed')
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

test('CSDN 正文和封面上传签名、文件名与图片格式一致，原始字节不变', async () => {
  const adapter = new CSDNAdapter()
  const suffixes = []
  const files = []
  await adapter.init({ async fetch(url, options) {
    if (url.endsWith('/image/direct/upload/signature')) {
      suffixes.push(JSON.parse(options.body).imageSuffix)
      return Response.json({ code: 200, data: { host: 'https://upload.example.org', customParam: {} } })
    }
    files.push(options.body.get('file'))
    return Response.json({ code: 200, data: { imageUrl: 'https://cdn.example.org/' + files.length } })
  } })
  const cover = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  const result = await prepareArticle({ markdown: '![图](' + pixel + ')', cover }, adapter, 'csdn')
  assert.deepEqual(suffixes, ['png', 'gif'])
  assert.deepEqual(files.map(file => [file.name, file.type]), [['image.png', 'image/png'], ['image.gif', 'image/gif']])
  assert.deepEqual(Buffer.from(await files[0].arrayBuffer()), Buffer.from(pixel.split(',')[1], 'base64'))
  assert.deepEqual(Buffer.from(await files[1].arrayBuffer()), Buffer.from(cover.split(',')[1], 'base64'))
  assert.ok(result.article.markdown.includes('https://cdn.example.org/1'))
  assert.equal(result.coverUrl, 'https://cdn.example.org/2')
})

test('CSDN 拒绝上传授权时不退回外链，也不把登录异常当作封面失败', async t => {
  const adapter = new CSDNAdapter()
  const source = 'https://93.184.216.34/image.png'
  const fetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', url => !String(url).startsWith('data:')
    ? new Response('test', { headers: { 'content-type': 'image/png' } })
    : fetch(url))
  for (const [status, body] of [[401, ''], [200, '{"code":403}'], [200, '{"code":500,"message":"请先登录"}']]) {
    await adapter.init(createRuntime({ async fetch() {
      return { status: () => status, body: () => body, headersArray: () => [], statusText: () => '', dispose() {} }
    } }))
    await assert.rejects(prepareArticle({ markdown: '![正文](' + source + ')' }, adapter, 'csdn'), /登录/)
    await assert.rejects(prepareArticle({ markdown: '正文', cover: source }, adapter, 'csdn'), /登录/)
  }
})
