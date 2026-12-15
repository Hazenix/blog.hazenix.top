import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { marked } from 'marked'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkStringify from 'remark-stringify'
import { visit } from 'unist-util-visit'

const maxImageBytes = 10 * 1024 * 1024
const allowedImageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

function publicAddress(address) {
  if (isIP(address) === 6) return /^(2|3)[0-9a-f]{3}:/i.test(address)
  if (isIP(address) !== 4) return false
  const [first, second] = address.split('.').map(Number)
  return !(
    first === 0 || first === 10 || first === 127 || first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && [0, 168].includes(second)) ||
    (first === 198 && [18, 19].includes(second))
  )
}

async function validateImageUrl(url) {
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('图片地址必须是公开 HTTPS URL')
  const addresses = isIP(url.hostname) ? [{ address: url.hostname }] : await lookup(url.hostname, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
    throw new Error('图片地址不能指向内网或保留地址')
  }
}

export async function fetchPublicImage(source, baseUrl) {
  if (source.startsWith('data:')) {
    const matched = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(source)
    if (!matched) throw new Error('不支持的 data URI 图片')
    const bytes = Buffer.from(matched[2], 'base64')
    if (!bytes.length || bytes.length > maxImageBytes) throw new Error('图片为空或超过 10MB')
    return new Blob([bytes], { type: matched[1] })
  }

  let url = new URL(source, baseUrl)
  for (let redirect = 0; redirect <= 3; redirect++) {
    await validateImageUrl(url)
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000) })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location || redirect === 3) throw new Error('图片重定向次数过多')
      url = new URL(location, url)
      continue
    }
    if (!response.ok) throw new Error(`图片下载失败：HTTP ${response.status}`)
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
    if (!allowedImageTypes.has(type)) throw new Error(`不支持的图片类型：${type || 'unknown'}`)
    if (Number(response.headers.get('content-length') || 0) > maxImageBytes) throw new Error('图片超过 10MB')
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > maxImageBytes) throw new Error('图片超过 10MB')
      chunks.push(chunk)
    }
    if (!size) throw new Error('图片为空')
    return new Blob(chunks, { type })
  }
  throw new Error('图片重定向次数过多')
}

async function uploadBodyImage(adapter, source, baseUrl) {
  const image = await fetchPublicImage(source, baseUrl)
  if (typeof adapter.uploadImage === 'function') {
    return adapter.uploadImage(image, `article-image.${image.type.split('/')[1]}`)
  }
  if (typeof adapter.uploadImageByUrl === 'function') {
    const dataUri = `data:${image.type};base64,${Buffer.from(await image.arrayBuffer()).toString('base64')}`
    const result = await adapter.uploadImageByUrl(dataUri)
    return result.url
  }
  throw new Error('目标平台不支持上传正文图片')
}

/** 先逐张转存正文图片；任何失败都阻止直接提交残缺文章。 */
export async function prepareArticle(article, adapter, platform, renderFormula) {
  const markdown = article.markdown.replace(/\[spacer\]/gi, '')
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkStringify)
  if (platform === 'weixin') processor.use(remarkMath)
  const tree = processor.parse(markdown)
  const imageNodes = []
  visit(tree, 'image', node => imageNodes.push(node))
  const htmlNodes = []
  visit(tree, 'html', node => htmlNodes.push(node))
  const formulaNodes = []
  if (platform === 'weixin') visit(tree, node => {
    if (node.type === 'math' || node.type === 'inlineMath') formulaNodes.push(node)
  })
  const uploaded = new Map()
  async function uploadOnce(source) {
    if (!uploaded.has(source)) uploaded.set(source, await uploadBodyImage(adapter, source, article.source?.url))
    return uploaded.get(source)
  }
  for (const node of imageNodes) {
    node.url = await uploadOnce(node.url)
  }
  for (const node of htmlNodes) {
    const pattern = /(<img\b[^>]*\bsrc\s*=\s*)(["'])(.*?)\2/gi
    const matches = [...node.value.matchAll(pattern)]
    for (const match of matches) {
      const uploadedUrl = await uploadOnce(match[3])
      node.value = node.value.replace(match[0], `${match[1]}${match[2]}${uploadedUrl}${match[2]}`)
    }
  }
  for (const node of formulaNodes) {
    if (!renderFormula) throw new Error('微信公众号公式渲染服务不可用')
    const formulaImage = await renderFormula(node.value, node.type === 'math')
    const result = await adapter.uploadImageByUrl(formulaImage)
    node.type = 'html'
    node.value = `<img src="${result.url}" alt="公式">`
  }
  const preparedMarkdown = imageNodes.length || uploaded.size || formulaNodes.length ? processor.stringify(tree) : markdown
  const preparedArticle = {
    ...article,
    markdown: preparedMarkdown,
    html: marked.parse(preparedMarkdown, { async: false }),
  }

  let coverStatus = article.cover ? 'unsupported' : 'none'
  let coverUrl
  if (article.cover && ['csdn', 'juejin', 'weixin'].includes(platform)) {
    try {
      const cover = await fetchPublicImage(article.cover, article.source?.url)
      // 掘金的 URL 上传失败时会原样返回 data URI。二进制接口带上传请求头且会抛出失败。
      const uploadedCover = platform === 'weixin'
        ? await adapter.uploadImageByUrl(`data:${cover.type};base64,${Buffer.from(await cover.arrayBuffer()).toString('base64')}`)
        : { url: await adapter.uploadImage(cover, `cover.${cover.type.split('/')[1]}`) }
      if (!/^https?:\/\//i.test(uploadedCover?.url) || (platform === 'weixin' && !uploadedCover.attrs?.fileid)) {
        throw new Error('平台未返回可绑定的封面')
      }
      if (platform === 'csdn') {
        coverUrl = uploadedCover.url
      } else {
        const originalUpload = adapter.uploadImageByUrl.bind(adapter)
        adapter.uploadImageByUrl = source => source === article.cover ? Promise.resolve(uploadedCover) : originalUpload(source)
      }
      coverStatus = 'uploaded'
    } catch {
      // 封面失败不改变正文分发结果；禁止适配器再次上传并掩盖失败状态。
      preparedArticle.cover = undefined
      coverStatus = 'failed'
    }
  }
  return { article: preparedArticle, coverStatus, coverUrl }
}
