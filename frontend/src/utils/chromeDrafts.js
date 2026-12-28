import MarkdownIt from 'markdown-it'
import { keepExternalLinkText } from '../../../distribution-service/src/wechat-links.mjs'

// 使用独立 fetch，避免把管理端的 authentication 请求头带给其他进程。
const local = 'http://127.0.0.1:47823'
const options = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' }
const legacyPlatforms = ['zhihu', 'aliyun']
const supported = [...legacyPlatforms, 'weixin']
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
  if (helper.state === 'ready') {
    for (const id of helper.platforms) {
      // 服务器已验证的公众号仍走原通道，保留图片转存和封面上传。
      if (id === 'weixin' && accounts[id]?.verified && accounts[id].connected) continue
      next[id] = { ...accounts[id], connected: true, chrome: true, verified: false }
    }
  }
  return next
}

export function accountLabel(id, account, { state: status }) {
  if (id === 'weixin' && account?.chrome) return '本机 Chrome · 同步时验证'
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

export function editorInput({ taskId, platform, title, remoteId, markdown, sourceUrl }) {
  if (!supported.includes(platform)) throw new Error('平台不支持本机分发')
  const md = new MarkdownIt({ html: false, linkify: true })
  // 公众号去掉外链后只能复制文字，保留 %20 等编码，避免网址被空格截断。
  if (platform === 'weixin') md.normalizeLinkText = value => value
  md.normalizeLink = href => {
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
  try {
    const response = await fetcher(local + '/draft', {
      ...options, method: 'POST', body: JSON.stringify(editorInput(draft)),
      headers: { 'Content-Type': 'application/json', 'X-Hazenix-Draft': '1' },
      signal: AbortSignal.timeout(210000),
    })
    if (!response.ok) return pending
    const { taskId, state, remoteId, reason } = await response.json()
    if (taskId !== draft.taskId || !['draft', 'pending', 'failed', 'needs_auth'].includes(state)) return pending
    if (remoteId != null && (typeof remoteId !== 'string' || !/^[1-9]\d{0,29}$/.test(remoteId) ||
      (draft.remoteId && draft.remoteId !== remoteId))) return pending
    if (state === 'draft' && !remoteId) return pending
    const receipt = { taskId, state, remoteId }
    if (['failed', 'pending'].includes(state) && failureReasons.includes(reason)) receipt.reason = reason
    return receipt
  } catch { return pending }
}
