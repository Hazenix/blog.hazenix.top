import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { createRuntime } from '../src/runtime.mjs'

const platforms = {
  csdn: ['csdn.ts', 'CSDNAdapter', 'https://editor.csdn.net/md/'],
  zhihu: ['zhihu.ts', 'ZhihuAdapter', 'https://zhuanlan.zhihu.com/write'],
  juejin: ['juejin.ts', 'JuejinAdapter', 'https://juejin.cn/editor/drafts/new'],
  aliyun: ['aliyun.ts', 'AliyunAdapter', 'https://developer.aliyun.com/article'],
  weixin: ['weixin.ts', 'WeixinAdapter', 'https://mp.weixin.qq.com/'],
}
const platform = process.argv[2]
if (!platforms[platform]) throw new Error('需要指定 csdn、zhihu、juejin、aliyun 或 weixin')
const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const upstreamRoot = join(serviceRoot, '.upstream', 'packages', 'core', 'src')
const [file, className, loginUrl] = platforms[platform]
const module = await import(pathToFileURL(join(upstreamRoot, 'adapters', 'platforms', file)).href)
const logger = await import(pathToFileURL(join(upstreamRoot, 'lib', 'logger.ts')).href)
logger.setLoggerConfig({ enabled: false })

const browser = await chromium.launch({ headless: false, channel: 'chrome' })
const prompt = createInterface({ input: process.stdin, output: process.stdout })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  const adapter = new module[className]()
  await adapter.init(createRuntime(context))
  for (;;) {
    await prompt.question(`请在打开的 Chrome 中完成 ${platform} 登录，然后在此按 Enter 检查。`)
    const auth = await adapter.checkAuth()
    if (!auth.isAuthenticated) {
      console.log('平台尚未确认登录，请继续操作。')
      continue
    }
    const directory = await mkdtemp(join(tmpdir(), 'hazenix-login-'))
    const path = join(directory, `${platform}.json`)
    await writeFile(path, JSON.stringify(await context.storageState()), { mode: 0o600 })
    console.log(`登录成功。临时会话文件：${path}`)
    break
  }
} finally {
  prompt.close()
  await browser.close()
}
