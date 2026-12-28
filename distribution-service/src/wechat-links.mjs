function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** 公众号不接受站外可点击链接；保留链接文字与完整 URL，避免正文信息丢失。 */
export function keepExternalLinkText(html) {
  return html.replace(/<a\s+[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (full, href, text) => {
    if (href.startsWith('#')) return full
    try {
      const url = new URL(href.replaceAll('&amp;', '&'))
      if (url.protocol === 'https:' && ['mp.weixin.qq.com', 'weixin.qq.com'].includes(url.hostname)) return full
      if (['https:', 'http:'].includes(url.protocol)) {
        const address = escapeHtml(url.href)
        // Markdown 自动链接的文字已经是目标地址，根域名显示时可能省略末尾斜杠。
        if (text === address || text === href || (text === url.origin && address === text + '/')) return text
        return `${text}（${address}）`
      }
    } catch { /* 相对链接不在公众号中保持可点击。 */ }
    return text
  })
}
