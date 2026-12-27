import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { parseHTML } from 'linkedom'
import { marked } from 'marked'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkStringify from 'remark-stringify'
import { visit } from 'unist-util-visit'
import { requiresLogin } from './draft-result.mjs'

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

async function uploadBodyImage(adapter, image) {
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

function articleLink(href, baseUrl) {
  if (!baseUrl || !href || href.startsWith('#') || /^[a-z][\w+.-]*:/i.test(href)) return href
  try {
    const url = new URL(href, baseUrl)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : href
  } catch {
    return href
  }
}

/** 转存真实图片节点，保留代码示例。站内链接在其他平台上必须指回原站。 */
export async function prepareArticle(article, adapter, platform, renderFormula) {
  const markdown = article.markdown.replace(/\[spacer\]/gi, '')
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkStringify)
  const tree = processor.parse(markdown)
  // 博客的目录指令在外部编辑器会显示成普通文字，只移除顶层独立段落。
  const tocNodes = tree.children.filter(node => node.type === 'paragraph' &&
    node.children.length === 1 && node.children[0].type === 'text' && /^\[toc\]$/i.test(node.children[0].value.trim()))
  tree.children = tree.children.filter(node => !tocNodes.includes(node))
  const baseUrl = article.source?.url
  const definitions = new Map()
  const linkReferences = new Set()
  const images = []
  const htmlNodes = []
  const formulaNodes = []
  let changed = tocNodes.length > 0
  visit(tree, node => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node)
    if (node.type === 'linkReference') linkReferences.add(node.identifier)
    if (node.type === 'image' || node.type === 'imageReference') images.push(node)
    if (node.type === 'html') htmlNodes.push(node)
    if (platform === 'weixin' && (node.type === 'math' || node.type === 'inlineMath')) formulaNodes.push(node)
    if (node.type === 'link' || node.type === 'definition') {
      const url = articleLink(node.url, baseUrl)
      if (url !== node.url) {
        node.url = url
        changed = true
      }
    }
  })
  const uploaded = new Map()
  let linkedImages = 0
  async function uploadOnce(source) {
    const absolute = articleLink(source, baseUrl)
    if (!uploaded.has(absolute)) {
      const image = await fetchPublicImage(absolute, baseUrl)
      try {
        const url = await uploadBodyImage(adapter, image)
        if (!/^https?:\/\//i.test(url)) throw new Error('平台未返回有效的正文图片地址')
        uploaded.set(absolute, url)
      } catch (error) {
        // 只保留已验证可下载的公开原图。公众号要求平台素材，不能使用站外链接。
        if (platform === 'weixin' || !/^https:\/\//i.test(absolute) ||
          requiresLogin(error.message)) throw error
        uploaded.set(absolute, absolute)
        linkedImages++
      }
    }
    return uploaded.get(absolute)
  }
  const imageDefinitions = new Set()
  for (const node of images) {
    if (node.type === 'imageReference') {
      const definition = definitions.get(node.identifier)
      if (!definition) continue
      imageDefinitions.add(node.identifier)
      Object.assign(node, { type: 'image', url: definition.url, title: definition.title })
    }
    node.url = await uploadOnce(node.url)
  }
  // 图片引用展开后，普通链接共用的定义仍须保留。
  visit(tree, node => {
    if (node.children) node.children = node.children.filter(child =>
      child.type !== 'definition' || !imageDefinitions.has(child.identifier) || linkReferences.has(child.identifier))
  })
  for (const node of htmlNodes) {
    if (!/<(?:img|a)\s/i.test(node.value)) continue
    const { document } = parseHTML(node.value)
    for (const img of document.querySelectorAll('img')) {
      const source = img.getAttribute('src') || img.getAttribute('data-src')
      if (!source) throw new Error('正文图片缺少地址')
      img.setAttribute('src', await uploadOnce(source))
      for (const attribute of ['data-src', 'srcset', 'sizes']) img.removeAttribute(attribute)
    }
    for (const link of document.querySelectorAll('a[href]')) {
      link.setAttribute('href', articleLink(link.getAttribute('href'), baseUrl))
    }
    // 行内 HTML 的起止标签在 Markdown 语法树中是两个节点。
    const html = document.toString()
    node.value = /^<a\s[^>]*>$/i.test(node.value) ? html.replace(/<\/a>$/i, '') : html
    changed = true
  }
  if (['csdn', 'juejin', 'zhihu'].includes(platform)) {
    // 正文已按语法树处理。上游正则再处理会误传代码示例，或重复上传保留的外链。
    adapter.processImages = async content => content
  }
  if (platform === 'aliyun' && typeof adapter.uploadArticleImage === 'function') {
    // 上游会再下载、上传一次。只允许复用本篇已经转存成功的图片。
    const hosted = new Set(uploaded.values())
    adapter.uploadArticleImage = async src => {
      if (!hosted.has(src)) throw new Error('阿里云正文图片尚未转存')
      return src
    }
  }
  for (const node of formulaNodes) {
    if (!renderFormula) throw new Error('微信公众号公式渲染服务不可用')
    const formulaImage = await renderFormula(node.value, node.type === 'math')
    const result = await adapter.uploadImageByUrl(formulaImage)
    node.type = 'html'
    node.value = `<img src="${result.url}" alt="公式">`
  }
  const preparedMarkdown = changed || uploaded.size || formulaNodes.length ? processor.stringify(tree) : markdown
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
    } catch (error) {
      if (requiresLogin(error.message)) throw error
      // 封面失败不改变正文分发结果；禁止适配器再次上传并掩盖失败状态。
      preparedArticle.cover = undefined
      coverStatus = 'failed'
    }
  }
  return { article: preparedArticle, coverStatus, coverUrl, linkedImages }
}
