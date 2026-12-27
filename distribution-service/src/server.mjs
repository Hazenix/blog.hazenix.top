import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRuntime } from './runtime.mjs'
import { checkPublishingSession, draftFailure, safeMessage } from './draft-result.mjs'
import { configurePlatformRequests } from './platform-request.mjs'
import { juejinOptions } from './juejin-options.mjs'
import { keepExternalLinkText } from './wechat-links.mjs'
import { hasUsableSession, markSessionExpired, readSession, saveSession, sessionPath, sessionVersion, renewSessions, verifySavedSession } from './session.mjs'

const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const upstreamRoot = join(serviceRoot, '.upstream', 'packages', 'core', 'src', 'adapters', 'platforms')
const journalRoot = join(serviceRoot, '.jobs')
const platformModules = {
  csdn: ['csdn.ts', 'CSDNAdapter', 'https://editor.csdn.net/md/'],
  zhihu: ['zhihu.ts', 'ZhihuAdapter', 'https://zhuanlan.zhihu.com/write'],
  juejin: ['juejin.ts', 'JuejinAdapter', 'https://juejin.cn/editor/drafts/new'],
  aliyun: ['aliyun.ts', 'AliyunAdapter', 'https://developer.aliyun.com/article'],
  weixin: ['weixin.ts', 'WeixinAdapter', 'https://mp.weixin.qq.com/'],
}

const token = process.env.DISTRIBUTION_INTERNAL_TOKEN
const key = Buffer.from(process.env.DISTRIBUTION_SESSION_KEY || '', 'base64')
const browserLoginEnabled = process.env.DISTRIBUTION_BROWSER_LOGIN_ENABLED !== 'false'
if (!token || token.includes('YOUR_') || key.length !== 32) {
  throw new Error('DISTRIBUTION_INTERNAL_TOKEN 和 32 字节 DISTRIBUTION_SESSION_KEY 必须配置')
}
if (!existsSync(upstreamRoot)) throw new Error('未找到 Wechatsync Core，请先运行 npm run setup:upstream')

// 小内存服务器按需加载适配器，健康检查与查询授权状态不需要加载浏览器、解析器或公式引擎。
// 上游默认会打印请求和平台响应；其中可能带有登录令牌或用户内容。
const upstreamLogger = await import(pathToFileURL(join(serviceRoot, '.upstream', 'packages', 'core', 'src', 'lib', 'logger.ts')).href)
upstreamLogger.setLoggerConfig({ enabled: false })

// Core 的 CSDN 适配器使用浏览器 FileReader；此处只补它需要的 data URI 能力。
if (!globalThis.FileReader) {
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(bytes => {
        this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`
        this.onload?.()
      }).catch(error => this.onerror?.(error))
    }
  }
}
if (!globalThis.NodeFilter) globalThis.NodeFilter = { SHOW_TEXT: 4 }

let browser
const logins = new Map()

async function getBrowser() {
  const { chromium } = await import('playwright')
  browser ||= await chromium.launch({ headless: true })
  return browser
}

function journalPath(articleId, platform) { return join(journalRoot, `${articleId}-${platform}.json`) }

async function readJournal(articleId, platform) {
  const path = journalPath(articleId, platform)
  return existsSync(path) ? JSON.parse(await readFile(path, 'utf8')).remoteId : undefined
}

async function saveJournal(articleId, platform, remoteId) {
  await mkdir(journalRoot, { recursive: true, mode: 0o700 })
  const path = journalPath(articleId, platform)
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify({ remoteId }), { mode: 0o600 })
  await rename(temporary, path)
}

async function createContext(platform) {
  const storageState = await readSession(platform)
  return (await getBrowser()).newContext({
    viewport: { width: 1100, height: 800 },
    storageState,
    acceptDownloads: false,
  })
}

async function createPublishingContext(platform) {
  const { request: playwrightRequest } = await import('playwright')
  // 平台适配器发布草稿只走 HTTP；复用登录 Cookie 即可，不占用生产机的浏览器内存。
  return playwrightRequest.newContext({ storageState: await readSession(platform) })
}

async function createAdapter(platform, context, timeout) {
  const [file, className] = platformModules[platform]
  const module = await import(pathToFileURL(join(upstreamRoot, file)).href)
  const adapter = new module[className]()
  const runtime = createRuntime(context, timeout)
  await adapter.init(runtime)
  if (platform === 'weixin') {
    adapter.stripExternalLinks = keepExternalLinkText
    adapter.processLatex = content => content
  }
  return { adapter, runtime }
}

const accountChecks = new Map()
const publishing = new Set()
function accountStatus(platform) {
  const path = sessionPath(platform)
  // 发稿会话也可能轮换，不能让后台探测用旧会话覆盖它。
  if (publishing.has(platform)) {
    return { saved: existsSync(path), connected: hasUsableSession(path), unavailable: true }
  }
  const key = platform + ':' + sessionVersion(path)
  if (!accountChecks.has(key)) {
    let updated
    const options = {}
    const check = verifySavedSession(path, async () => {
      const context = await createPublishingContext(platform)
      try {
        const { adapter, runtime } = await createAdapter(platform, context, 5000)
        const before = await context.storageState()
        const problem = await checkPublishingSession(platform, adapter, runtime, options)
        if (!problem) {
          const after = await context.storageState()
          if (JSON.stringify(before.cookies) !== JSON.stringify(after.cookies)) updated = after
        }
        return problem
      } finally {
        await context.dispose()
      }
    }, version => updated && saveSession(platform, updated, version))
      .then(status => status.verified ? { ...status, ...options } : status)
      .finally(() => accountChecks.delete(key))
    accountChecks.set(key, check)
  }
  return accountChecks.get(key)
}

const renewalHours = Number(process.env.DISTRIBUTION_RENEWAL_HOURS ?? 6)
if (!Number.isInteger(renewalHours) || renewalHours < 0 || renewalHours > 168) {
  throw new Error('DISTRIBUTION_RENEWAL_HOURS 应为 0 至 168 的整数')
}
if (renewalHours) {
  const renew = () => renewSessions(Object.keys(platformModules),
    platform => !logins.has(platform) && hasUsableSession(sessionPath(platform)), accountStatus)
  setTimeout(renew, 60_000).unref()
  setInterval(renew, renewalHours * 3_600_000).unref()
}

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(data))
}

async function readJson(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > 24 * 1024 * 1024) throw new Error('请求体超过 24MB')
    chunks.push(chunk)
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}

function authorized(request) {
  const given = request.headers['x-distribution-token']
  if (typeof given !== 'string') return false
  const actualBytes = Buffer.from(token)
  const givenBytes = Buffer.from(given)
  return actualBytes.length === givenBytes.length && timingSafeEqual(actualBytes, givenBytes)
}

async function startLogin(platform) {
  if (!browserLoginEnabled) throw new Error('当前服务器不支持浏览器登录，请在本机运行 npm run login:local -- 平台')
  await logins.get(platform)?.context.close()
  const context = await createContext(platform)
  const page = await context.newPage()
  await page.goto(platformModules[platform][2], { waitUntil: 'domcontentloaded', timeout: 30_000 })
  logins.set(platform, { context, page })
  return { url: page.url() }
}

async function handleInput(platform, input) {
  const login = logins.get(platform)
  if (!login) throw new Error('请先打开平台登录窗口')
  const { page } = login
  if (input.action === 'click') {
    const x = Number(input.x)
    const y = Number(input.y)
    if (![x, y].every(Number.isFinite) || x < 0 || x > 1100 || y < 0 || y > 800) throw new Error('无效的点击坐标')
    await page.mouse.click(x, y)
  } else if (input.action === 'type') {
    if (typeof input.text !== 'string' || input.text.length > 500) throw new Error('输入内容无效')
    await page.keyboard.type(input.text)
  } else if (input.action === 'press') {
    if (!['Enter', 'Tab', 'Backspace', 'Escape', 'ArrowUp', 'ArrowDown'].includes(input.key)) throw new Error('无效按键')
    await page.keyboard.press(input.key)
  } else if (input.action === 'scroll') {
    const offset = Number(input.y)
    if (!Number.isFinite(offset) || Math.abs(offset) > 1200) throw new Error('滚动距离无效')
    await page.mouse.wheel(0, offset)
  } else {
    throw new Error('未知登录操作')
  }
  return { url: page.url() }
}

async function completeLogin(platform) {
  const login = logins.get(platform)
  if (!login) throw new Error('请先打开平台登录窗口')
  const { adapter } = await createAdapter(platform, login.context)
  const auth = await adapter.checkAuth()
  if (!auth.isAuthenticated) return { connected: false, message: '平台仍未登录，请继续操作' }
  await saveSession(platform, await login.context.storageState())
  await login.context.close()
  logins.delete(platform)
  return { connected: true, username: auth.username || '' }
}

async function cancelLogin(platform) {
  const login = logins.get(platform)
  if (login) {
    await login.context.close()
    logins.delete(platform)
  }
  return { closed: true }
}

async function publish(platform, payload) {
  const path = sessionPath(platform)
  if (!hasUsableSession(path)) return { state: 'needs_auth', message: '请先授权平台账号' }
  const version = sessionVersion(path)
  const context = await createPublishingContext(platform)
  let submitted = false
  let coverStatus = 'none'
  try {
    const { adapter, runtime } = await createAdapter(platform, context)
    const sessionError = await checkPublishingSession(platform, adapter, runtime)
    if (sessionError) {
      if (sessionError.state === 'needs_auth') await markSessionExpired(path, version)
      return sessionError
    }
    const { prepareArticle } = await import('./content.mjs')
    let renderer
    const renderFormula = async (latex, display) => {
      renderer ||= (await import('./formula.mjs')).createFormulaRenderer()
      return renderer(latex, display)
    }
    const prepared = await prepareArticle(payload.article, adapter, platform, renderFormula)
    const { article, coverUrl } = prepared
    coverStatus = prepared.coverStatus
    const remoteId = payload.remoteId || await readJournal(payload.articleId, platform)
    configurePlatformRequests(runtime, platform, remoteId, coverUrl, article, payload.settings,
      createdId => saveJournal(payload.articleId, platform, createdId))
    submitted = true
    const result = await adapter.publish(article, { draftOnly: true })
    if (!result.success || !result.postId) {
      const createdId = remoteId || await readJournal(payload.articleId, platform)
      return draftFailure(safeMessage(result.error || '平台未返回稿件 ID'), createdId, coverStatus)
    }
    await saveJournal(payload.articleId, platform, String(result.postId))
    if (sessionVersion(path) === version) await saveSession(platform, await context.storageState(), version)
    const notices = [remoteId ? '草稿已更新' : '草稿已创建']
    if (prepared.linkedImages) notices.push(prepared.linkedImages + ' 张正文图片转存失败，已保留原图链接，请检查预览')
    if (coverStatus === 'failed') notices.push('封面未成功')
    if (platform === 'weixin') {
      if (keepExternalLinkText(article.html) !== article.html) notices.push('站外链接已转为不可点击的文本')
      notices.push('请在公众号后台查看')
    }
    return {
      state: 'draft',
      remoteId: String(result.postId),
      // 公众号上游编辑链接包含 token 参数，不能落库或返回管理页面。
      remoteUrl: platform === 'weixin' ? 'https://mp.weixin.qq.com/' : result.postUrl || '',
      coverStatus,
      message: notices.join('，'),
    }
  } catch (error) {
    const createdId = payload.remoteId || await readJournal(payload.articleId, platform)
    return draftFailure(safeMessage(error.message), createdId, coverStatus, submitted)
  } finally {
    await context.dispose()
  }
}

const server = createServer(async (request, response) => {
  try {
    if (!authorized(request)) return send(response, 401, { error: 'Unauthorized' })
    const url = new URL(request.url, 'http://localhost')
    if (request.method === 'GET' && url.pathname === '/health') return send(response, 200, { ok: true })
    if (request.method === 'GET' && url.pathname === '/accounts') {
      const options = juejinOptions()
      const accounts = await Promise.all(Object.keys(platformModules).map(async platform => [platform, {
        ...await accountStatus(platform),
        ...(platform === 'juejin' ? await options : {}),
        loginOpen: logins.has(platform),
        loginMode: browserLoginEnabled ? 'browser' : 'local',
      }]))
      return send(response, 200, Object.fromEntries(accounts))
    }
    const match = /^\/accounts\/(csdn|zhihu|juejin|aliyun|weixin)\/(start|screenshot|input|complete|cancel)$/.exec(url.pathname)
    if (match) {
      const [, platform, action] = match
      if (action === 'start' && request.method === 'POST') return send(response, 200, await startLogin(platform))
      if (action === 'input' && request.method === 'POST') return send(response, 200, await handleInput(platform, await readJson(request)))
      if (action === 'complete' && request.method === 'POST') return send(response, 200, await completeLogin(platform))
      if (action === 'cancel' && request.method === 'POST') return send(response, 200, await cancelLogin(platform))
      if (action === 'screenshot' && request.method === 'GET') {
        const login = logins.get(platform)
        if (!login) return send(response, 404, { error: '登录窗口未打开' })
        const png = await login.page.screenshot({ type: 'png' })
        return send(response, 200, { image: png.toString('base64'), url: login.page.url() })
      }
    }
    if (request.method === 'POST' && url.pathname === '/publish') {
      const body = await readJson(request)
      if (!platformModules[body.platform] || !Number.isSafeInteger(body.articleId) || body.articleId <= 0 ||
        !body.article || typeof body.article.title !== 'string' ||
        typeof body.article.markdown !== 'string' || body.article.title.length > 255 || body.article.markdown.length > 17_000_000) {
        return send(response, 400, { error: '无效的分发稿' })
      }
      const platform = body.platform
      if (publishing.has(platform)) return send(response, 409, { error: '该平台正在分发' })
      publishing.add(platform)
      try {
        await accountChecks.get(platform + ':' + sessionVersion(sessionPath(platform)))
        return send(response, 200, await publish(platform, body))
      } finally {
        publishing.delete(platform)
      }
    }
    return send(response, 404, { error: 'Not Found' })
  } catch (error) {
    // 平台响应中可能含 Cookie 或签名 URL；日志与浏览器只展示固定错误类别。
    console.error('Distribution service operation failed:', error.name, safeMessage(error.message))
    return send(response, 500, { error: safeMessage(error.message) })
  }
})

const port = Number(process.env.DISTRIBUTION_PORT || 9091)
const host = process.env.DISTRIBUTION_HOST || '127.0.0.1'
if (!['127.0.0.1', '0.0.0.0'].includes(host)) throw new Error('无效的 DISTRIBUTION_HOST')
server.listen(port, host, () => console.log(`Distribution service listening on ${host}:${port}`))
