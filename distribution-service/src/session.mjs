import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sessionRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '.sessions')
const key = Buffer.from(process.env.DISTRIBUTION_SESSION_KEY || '', 'base64')

export function sessionPath(platform) { return join(sessionRoot, `${platform}.json.enc`) }

// 登录工具以原子替换写入新文件。旧请求晚到的失效结果只对原会话生效。
export function sessionVersion(path) {
  const file = statSync(path, { throwIfNoEntry: false, bigint: true })
  return file && `${file.ino}:${file.mtimeNs}`
}

export function hasUsableSession(path) {
  const version = sessionVersion(path)
  if (!version) return false
  const marker = path + '.expired'
  return !existsSync(marker) || readFileSync(marker, 'utf8') !== version
}

export async function markSessionExpired(path, version) {
  if (version && sessionVersion(path) === version) {
    await writeFile(path + '.expired', version, { mode: 0o600 })
  }
}

/** 失效标记仅用于上次校验结果。刷新时仍用原会话向平台确认，避免一次拒绝永久锁住账号。 */
export async function verifySavedSession(path, verify, persist) {
  const version = sessionVersion(path)
  if (!version) return { saved: false, connected: false }
  try {
    const problem = await verify()
    if (sessionVersion(path) !== version) return { saved: true, connected: false, unavailable: true }
    if (problem?.state === 'needs_auth') {
      if (hasUsableSession(path)) await markSessionExpired(path, version)
      return { saved: true, connected: false }
    }
    if (!problem) {
      await persist?.(version)
      if (!hasUsableSession(path)) await writeFile(path + '.expired', '', { mode: 0o600 })
      return { saved: true, connected: true, verified: true }
    }
  } catch {
    // 单个平台异常不能影响其他平台，也不能把联网失败当作登录过期。
  }
  return { saved: true, connected: hasUsableSession(path), unavailable: true }
}

export async function readSession(platform) {
  if (!existsSync(sessionPath(platform))) return undefined
  if (key.length !== 32) throw new Error('DISTRIBUTION_SESSION_KEY 必须是 32 字节密钥的 Base64')
  const encrypted = JSON.parse(await readFile(sessionPath(platform), 'utf8'))
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(encrypted.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'))
  const plain = Buffer.concat([
    decipher.update(Buffer.from(encrypted.data, 'base64')),
    decipher.final(),
  ])
  return JSON.parse(plain.toString('utf8'))
}

export async function saveSession(platform, state, expectedVersion) {
  if (key.length !== 32) throw new Error('DISTRIBUTION_SESSION_KEY 必须是 32 字节密钥的 Base64')
  await mkdir(sessionRoot, { recursive: true, mode: 0o700 })
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()])
  const encrypted = JSON.stringify({
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  })
  const temporary = `${sessionPath(platform)}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temporary, encrypted, { mode: 0o600 })
  if (expectedVersion && sessionVersion(sessionPath(platform)) !== expectedVersion) {
    await unlink(temporary)
    throw new Error('授权已更新，放弃保存旧会话')
  }
  await rename(temporary, sessionPath(platform))
}

// 后台只检查仍然有效的授权，串行处理以限制内存和并发请求。
export async function renewSessions(platforms, eligible, check) {
  for (const platform of platforms) {
    try {
      if (eligible(platform)) await check(platform)
    } catch {
      console.warn('授权检查暂不可用', platform)
    }
  }
}
