import MarkdownIt from 'markdown-it'
import { validDraftId } from './distributionResults.js'
import { keepExternalLinkText } from '../../../distribution-service/src/wechat-links.mjs'

// 使用独立 fetch，避免把管理端的 authentication 请求头带给其他进程。
const local = 'http://127.0.0.1:47823'
const options = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' }
const legacyPlatforms = ['zhihu', 'aliyun']
const supported = [...legacyPlatforms, 'weixin', 'x']
const failureReasons = ['foreground', 'permission', 'invalid', 'editor', 'existing', 'title', 'body', 'save', 'readback']

export async function helperStatus(fetcher = fetch, events = globalThis.document) {
  let blocked = false
  // 跨来源的违规事件可能只提供被拦截的源，不能用前缀匹配其他端口。
  function onViolation({ disposition, effectiveDirective, blockedURI }) {
    if (disposition === 'enforce' && effectiveDirective === 'connect-src' &&
      [local, local + '/', local + '/status'].includes(blockedURI)) blocked = true
  }
  events?.addEventListener('securitypolicyviolation', onViolation)
  try {
    const response = await fetcher(local + '/status', { ...options, signal: AbortSignal.timeout(2000) })
    const data = await response.json()
    if (response.ok && data.helper === 'hazenix-chrome-v1' && typeof data.ready === 'boolean') {
      if (!data.ready) return { state: 'permission' }
      // 早期助手没有平台列表，只能处理知乎、阿里云。
      const platforms = data.platforms === undefined ? legacyPlatforms
        : supported.filter(id => Array.isArray(data.platforms) && data.platforms.includes(id))
      return { state: 'ready', platforms }
    }
  } catch {
    // fetch 先拒绝，Chrome 随后才分发 securitypolicyviolation。
    await new Promise(resolve => setTimeout(resolve, 0))
    if (blocked) return { state: 'policy' }
  } finally {
    events?.removeEventListener('securitypolicyviolation', onViolation)
  }
  return { state: 'offline' }
}

export function accountsWithChrome(accounts, helper) {
  const next = { ...accounts }
  // X 只允许本机分发，忽略服务器可能返回的旧授权。
  delete next.x
  if (helper.state === 'ready') {
    for (const id of helper.platforms) {
      // 服务器已验证的公众号仍走原通道，保留图片转存和封面上传。
      if (id === 'weixin' && accounts[id]?.verified && accounts[id].connected) continue
      next[id] = { ...next[id], connected: true, chrome: true, verified: false }
    }
  }
  return next
}

export function accountLabel(id, account, { state: status }) {
  if (id === 'x' && status === 'unsupported') return '需要 Mac 版 Chrome'
  if ((id === 'weixin' || id === 'x') && account?.chrome) return '本机 Chrome · 同步时验证'
  if (account?.chrome) return '本机 Chrome · 助手就绪'
  if (account?.verified) return '服务器 · 已验证'
  if (!account?.connected && supported.includes(id)) {
    if (status === 'ready') return '请更新本机助手'
    if (status === 'offline') return '本机助手未连接'
    if (status === 'permission') return '等待 Mac 授权'
    if (status === 'policy') return '页面安全策略拦截'
  }
  if (account?.unavailable) return '服务器暂时无法验证'
  if (account?.connected) return '服务器 · 已保存会话'
  return account?.saved ? '服务器会话不可用' : '未授权'
}

// X 粘贴富文本时可能丢失图片或链接目标，地址须能从正文直接复制。
function configureXRenderer(md) {
  const escape = md.utils.escapeHtml
  // 博客也支持 HTML 图片。只提取图片信息，其他原始 HTML 仍禁用。
  md.inline.ruler.before('html_inline', 'x_image', (state, silent) => {
    if (state.src[state.pos] !== '<') return false
    const tag = /^<img\s[^>]*>/i.exec(state.src.slice(state.pos, state.posMax))?.[0]
    if (!tag) return false
    if (!silent) {
      const attrs = {}
      for (const [, key, , value] of tag.matchAll(/\s(data-src|src|alt)\s*=\s*(["'])(.*?)\2/gi)) {
        attrs[key.toLowerCase()] = md.utils.unescapeAll(value)
      }
      const image = state.push('image', 'img', 0)
      const source = attrs['data-src'] || attrs.src
      image.attrSet('src', source ? md.normalizeLink(source) : '')
      image.content = attrs.alt || ''
    }
    state.pos += tag.length
    return true
  })
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const image = tokens[index]
    const src = image.attrGet('src')
    const alt = (image.children ? renderer.renderInlineAsText(image.children, options, env) : image.content).trim()
    const label = alt ? '图片：' + alt : '图片'
    return /^https?:\/\//i.test(src)
      ? `[${escape(label)}]（${escape(src)}）` : `[${escape(label)}，需手动补图]`
  }
  md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const link = tokens[index]
    const href = link.attrGet('href')
    const text = tokens[index + 1].content
    const visible = /^https?:\/\//i.test(text) && md.normalizeLink(text) === href
    env.linkSuffix = /^https?:\/\//i.test(href) && link.info !== 'auto' && !visible ? `（${escape(href)}）` : ''
    return renderer.renderToken(tokens, index, options)
  }
  md.renderer.rules.link_close = (tokens, index, options, env) => '</a>' + env.linkSuffix
}

export function editorInput({ taskId, platform, title, remoteId, markdown, sourceUrl }) {
  if (!supported.includes(platform)) throw new Error('平台不支持本机分发')
  if (platform === 'x' && remoteId != null && !validDraftId(platform, remoteId)) throw new Error('X 草稿编号无效')
  const md = new MarkdownIt({ html: false, linkify: true })
  if (platform === 'x') configureXRenderer(md)
  // 保留 %20 等编码，避免可复制的网址被空格截断。
  if (platform === 'weixin' || platform === 'x') md.normalizeLinkText = value => value
  md.normalizeLink = href => {
    if (platform === 'x' && /^data:/i.test(href)) return '#'
    if (href.startsWith('#')) return href
    try {
      const url = new URL(href, sourceUrl)
      return ['https:', 'http:'].includes(url.protocol) ? url.href : href
    } catch { return href }
  }
  const lines = markdown.replace(/\[spacer\]/gi, '').split(/\r?\n/)
  const tokens = md.parse(lines.join('\n'), {})
  for (const token of tokens) {
    if (token.type === 'inline' && token.level === 1 && /^\[toc\]$/i.test(token.content.trim())) {
      for (let i = token.map[0]; i < token.map[1]; i++) lines[i] = ''
    }
  }
  // 阿里云的 Markdown 编辑器会自行渲染正文。仅改写行内的相对链接，保留围栏代码。
  if (platform === 'aliyun') {
    for (const token of tokens) {
      if (token.type !== 'inline' || !token.map) continue
      for (let i = token.map[0]; i < token.map[1]; i++) {
        lines[i] = lines[i].replace(/`[^`]*`|\]\(([^\s)]+)(?=\s|\))/g,
          (match, href) => href && !/^[a-z][\w+.-]*:/i.test(href) ? '](' + md.normalizeLink(href) : match)
      }
    }
  }
  const text = lines.join('\n')
  const body = platform === 'aliyun' ? text : md.render(text)
  return { taskId, platform, title, remoteId, body: platform === 'weixin' ? keepExternalLinkText(body) : body }
}

export async function writeDraft(draft, fetcher = fetch) {
  const pending = { taskId: draft.taskId, state: 'pending' }
  if (draft.platform === 'x' && validDraftId('x', draft.remoteId)) pending.remoteId = draft.remoteId
  try {
    const response = await fetcher(local + '/draft', {
      ...options, method: 'POST', body: JSON.stringify(editorInput(draft)),
      headers: { 'Content-Type': 'application/json', 'X-Hazenix-Draft': '1' },
      signal: AbortSignal.timeout(210000),
    })
    if (!response.ok) return pending
    const { taskId, state, remoteId, reason } = await response.json()
    if (taskId !== draft.taskId || !['draft', 'pending', 'failed', 'needs_auth'].includes(state)) return pending
    if (remoteId != null && (!validDraftId(draft.platform, remoteId) ||
      (draft.remoteId && draft.remoteId !== remoteId))) return pending
    if (state === 'draft' && !remoteId) return pending
    const receipt = { taskId, state, remoteId: remoteId ?? pending.remoteId }
    if (['failed', 'pending'].includes(state) && failureReasons.includes(reason)) receipt.reason = reason
    return receipt
  } catch { return pending }
}
