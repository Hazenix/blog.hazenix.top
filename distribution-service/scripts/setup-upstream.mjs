import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

const upstreamCommit = '9bbf9572e31e16b7a79342f361974031116d41fb'
const upstreamArchiveHash = '761a6376d078f954348eaa743ca9cdabfbfb5252abbe3947aaa50eabb5b1de74'
const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const upstreamRoot = join(serviceRoot, '.upstream')

function run(command, args, cwd = serviceRoot) {
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}

if (!existsSync(upstreamRoot)) {
  // 固定提交的源码归档比部分克隆更适合网络不稳定的 ECS；校验内容后再安装依赖。
  const response = await fetch(`https://codeload.github.com/wechatsync/Wechatsync/tar.gz/${upstreamCommit}`, {
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error(`下载 Wechatsync Core 失败：HTTP ${response.status}`)
  const archive = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(archive).digest('hex') !== upstreamArchiveHash) {
    throw new Error('Wechatsync Core 源码归档校验失败')
  }
  const temporary = mkdtempSync(join(tmpdir(), 'wechatsync-core-'))
  try {
    const archivePath = join(temporary, 'source.tar.gz')
    writeFileSync(archivePath, archive)
    mkdirSync(upstreamRoot, { recursive: true })
    run('tar', ['-xzf', archivePath, '--strip-components=1', '-C', upstreamRoot])
    writeFileSync(join(upstreamRoot, '.source-commit'), upstreamCommit)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

const currentCommit = existsSync(join(upstreamRoot, '.git'))
  ? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: upstreamRoot, encoding: 'utf8' }).trim()
  : readFileSync(join(upstreamRoot, '.source-commit'), 'utf8').trim()

if (currentCommit !== upstreamCommit) {
  if (!existsSync(join(upstreamRoot, '.git'))) throw new Error('Wechatsync Core 源码版本不匹配')
  run('git', ['fetch', 'origin', upstreamCommit], upstreamRoot)
  const dirty = execFileSync('git', ['status', '--porcelain'], {
    cwd: upstreamRoot,
    encoding: 'utf8',
  }).trim()
  if (dirty) throw new Error(`上游检出目录有改动，请先检查 ${upstreamRoot}`)
  run('git', ['checkout', upstreamCommit], upstreamRoot)
}

// pnpm 12 将上游 package.json 的 onlyBuiltDependencies 改为 allowBuilds 配置。
const workspaceFile = join(upstreamRoot, 'pnpm-workspace.yaml')
const workspace = readFileSync(workspaceFile, 'utf8')
if (!workspace.includes('allowBuilds:')) {
  writeFileSync(workspaceFile, `${workspace.trimEnd()}\n\nallowBuilds:\n  esbuild: true\n`)
}
// Core 源码是 ESM；源码模式运行时需显式声明，避免 tsx 将 linkedom/worker 解析为 CJS。
const corePackageFile = join(upstreamRoot, 'packages/core/package.json')
const corePackage = JSON.parse(readFileSync(corePackageFile, 'utf8'))
if (corePackage.type !== 'module') {
  corePackage.type = 'module'
  writeFileSync(corePackageFile, `${JSON.stringify(corePackage, null, 2)}\n`)
}
run('pnpm', ['install', '--filter', '@wechatsync/core', '--frozen-lockfile'], upstreamRoot)
