import { randomUUID } from 'node:crypto'
import { parseHTML } from 'linkedom'
import { requiresLogin } from './draft-result.mjs'

// Core 的 CSDN 适配器使用浏览器 FileReader；此处只补它需要的 data URI 能力。
if (!globalThis.FileReader) {
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(bytes => {
        // CSDN 根据 URL 后缀签名，fetch 解码 data URI 时会忽略片段。
        const suffix = blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1]
        this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}#.${suffix}`
        this.onload?.()
      }).catch(error => this.onerror?.(error))
    }
  }
}

export function matchesHeaderRule(pattern, url) {
  const expression = `^${pattern.split('*').map(part => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')).join('.*')}$`
  return new RegExp(expression).test(url)
}

/** 发布时只需要带 Cookie 的 HTTP 会话；登录仍可使用浏览器上下文。 */
export function createRuntime(context, timeout = 60_000) {
  const rules = new Map()
  const storage = new Map()
  const session = new Map()
  const http = context.request || context

  async function cookiesFor(domain) {
    const hostname = domain.replace(/^\./, '').toLowerCase()
    if (typeof context.cookies === 'function') return context.cookies(`https://${hostname}`)
    const state = await http.storageState()
    return state.cookies.filter(cookie => {
      const cookieDomain = cookie.domain.replace(/^\./, '').toLowerCase()
      return hostname === cookieDomain || hostname.endsWith(`.${cookieDomain}`)
    })
  }

  return {
    type: 'node',
    async fetch(url, options = {}) {
      const headers = new Headers(options.headers)
      for (const rule of rules.values()) {
        if (matchesHeaderRule(rule.urlFilter, url)) {
          for (const [name, value] of Object.entries(rule.headers)) headers.set(name, value)
        }
      }

      const requestOptions = {
        method: options.method || 'GET',
        headers: Object.fromEntries(headers),
        timeout,
        failOnStatusCode: false,
      }
      const body = options.body
      if (body instanceof FormData) {
        const multipart = {}
        for (const [name, value] of body) {
          multipart[name] = value instanceof Blob
            ? { name: value.name || 'image', mimeType: value.type || 'application/octet-stream', buffer: Buffer.from(await value.arrayBuffer()) }
            : value
        }
        requestOptions.multipart = multipart
      } else if (body instanceof Blob) {
        requestOptions.data = Buffer.from(await body.arrayBuffer())
      } else if (body instanceof URLSearchParams) {
        requestOptions.data = body.toString()
      } else if (body != null) {
        requestOptions.data = body
      }

      const response = await http.fetch(url, requestOptions)
      // Playwright 已解压响应并维护 Cookie。合并的 Set-Cookie 中可能有换行，
      // 直接传给 Web Headers 既会抛错，也会把会话内容带进异常消息。
      const responseHeaders = new Headers()
      for (const { name, value } of response.headersArray()) {
        if (/^(set-cookie2?|content-encoding|content-length)$/i.test(name)) continue
        responseHeaders.append(name, value)
      }
      const empty = [204, 205, 304].includes(response.status())
      try {
        const result = new Response(empty ? null : await response.body(), {
          status: response.status(),
          statusText: response.statusText(),
          headers: responseHeaders,
        })
        // 上游把上传签名失败统一退回原图，需提前识别登录失效。
        if (url === 'https://bizapi.csdn.net/resource-api/v1/image/direct/upload/signature') {
          const signature = await result.clone().json().catch(() => null)
          if ([401, 403].includes(result.status) || [401, 403].includes(Number(signature?.code)) ||
            (signature?.code !== 200 && (requiresLogin(signature?.message) || requiresLogin(signature?.msg)))) {
            throw new Error('请先登录 CSDN')
          }
        }
        return result
      } finally {
        // 长文有多次图片请求，及时释放 Playwright 缓存的原始响应。
        await response.dispose()
      }
    },
    cookies: {
      get: cookiesFor,
      async set(cookie) {
        if (typeof context.addCookies !== 'function') throw new Error('HTTP 会话不支持直接设置 Cookie')
        await context.addCookies([{ ...cookie, url: `https://${cookie.domain.replace(/^\./, '')}` }])
      },
      async remove(name, domain) {
        if (typeof context.clearCookies !== 'function') throw new Error('HTTP 会话不支持直接删除 Cookie')
        await context.clearCookies({ name, domain })
      },
    },
    async getCookie(domain, name) {
      const cookies = await cookiesFor(domain)
      return cookies.find(cookie => cookie.name === name)?.value ?? null
    },
    storage: {
      async get(key) { return storage.get(key) ?? null },
      async set(key, value) { storage.set(key, value) },
      async remove(key) { storage.delete(key) },
    },
    session: {
      async get(key) { return session.get(key) ?? null },
      async set(key, value) { session.set(key, value) },
    },
    headerRules: {
      async add(rule) { const id = randomUUID(); rules.set(id, rule); return id },
      async remove(id) { rules.delete(id) },
      async clear() { rules.clear() },
    },
    dom: {
      async parseHTML(html) { return parseHTML(html).document },
      querySelector(document, selector) { return document.querySelector(selector) },
      querySelectorAll(document, selector) { return [...document.querySelectorAll(selector)] },
      getTextContent(element) { return element.textContent || '' },
      getInnerHTML(element) { return element.innerHTML || '' },
    },
  }
}
