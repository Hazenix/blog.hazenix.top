import { saveSession } from './session.mjs'

const platform = process.argv[2]
if (!['csdn', 'zhihu', 'juejin', 'aliyun', 'weixin'].includes(platform)) {
  throw new Error('需要指定 csdn、zhihu、juejin、aliyun 或 weixin')
}

const chunks = []
let size = 0
for await (const chunk of process.stdin) {
  size += chunk.length
  if (size > 4 * 1024 * 1024) throw new Error('登录会话超过 4MB')
  chunks.push(chunk)
}
const state = JSON.parse(Buffer.concat(chunks).toString('utf8'))
if (!Array.isArray(state.cookies) || !Array.isArray(state.origins) || state.cookies.length > 1000 ||
    state.cookies.some(cookie => typeof cookie.name !== 'string' || typeof cookie.value !== 'string' ||
      typeof cookie.domain !== 'string')) {
  throw new Error('登录会话格式无效')
}
await saveSession(platform, state)
console.log(`${platform} 登录会话已加密导入`)
