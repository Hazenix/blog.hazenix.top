import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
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

export async function saveSession(platform, state) {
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
  const temporary = `${sessionPath(platform)}.${process.pid}.tmp`
  await writeFile(temporary, encrypted, { mode: 0o600 })
  await rename(temporary, sessionPath(platform))
}
