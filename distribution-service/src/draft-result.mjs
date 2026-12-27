// 部分上游 checkAuth 会把网络故障和 HTTP 5xx 一并吞掉，返回未登录。
// 检查时只保留状态，不把请求头、用户信息或响应正文写入任务记录。
export async function checkPublishingSession(platform, adapter, runtime, options) {
  const fetch = runtime.fetch
  let failure = '网络请求未完成'
  runtime.fetch = async (...args) => {
    const response = await fetch.apply(runtime, args)
    if ([401, 403].includes(response.status)) {
      failure = null
    } else if (!response.ok) {
      failure = 'HTTP ' + response.status
    } else {
      failure = null
      if (platform !== 'weixin') {
        const result = await response.clone().json().catch(() => null)
        if (!result) failure = '平台返回的账号信息格式异常'
        // CSDN 登录检查已返回编辑器专栏，只取名称，不转发账号信息。
        if (options && platform === 'csdn' && result?.code === 200 && Array.isArray(result.data?.categorys)) {
          options.columns = result.data.categorys.filter(name => typeof name === 'string' && name.trim())
        }
      }
    }
    return response
  }
  try {
    const auth = await adapter.checkAuth()
    if (auth.isAuthenticated) return null
    if (failure) return { state: 'failed', message: '未能检查登录状态（' + failure + '），请稍后单独重试' }
    return { state: 'needs_auth', message: '平台未确认登录，请在平台完成验证并重新授权' }
  } finally {
    runtime.fetch = fetch
  }
}

export function safeMessage(message) {
  const detail = String(message || '操作失败')
  // HTTP 库的异常可能附带整段请求头、签名 URL、响应正文或多行调用日志。
  if (/headers?\.|invalid header|cookie|session[_-]?id|authorization|bearer\s|(?:token|secret|signature|key|csrf)\s*["']?\s*[:=]/i.test(detail)) {
    return '平台请求异常，敏感信息已隐藏'
  }
  return detail.split(/[\r\n]/, 1)[0].replace(/https?:\/\/[^\s"'<>]+/gi, '[URL]').slice(0, 300)
}

export function requiresLogin(message) {
  return /验证码|登录|captcha|unauthorized/i.test(message)
}

export function draftFailure(message, remoteId, coverStatus, uncertain = false) {
  const result = { remoteId, coverStatus, message }
  if (requiresLogin(message)) {
    return { ...result, state: 'needs_auth', message: '请在平台完成验证并重新授权，再单独重试' }
  }
  if (/封面|cover (?:image )?(?:is )?(?:missing|required|invalid)/i.test(message)) {
    const next = remoteId ? '请核对已有草稿后重试' : '未创建稿件，请补充封面后重试'
    return { ...result, state: 'pending', coverStatus: 'failed', message: '封面未成功，' + next }
  }
  const unconfirmed = uncertain || remoteId || /timeout|timed out|ECONNRESET|未返回稿件 ID/i.test(message)
  return { ...result, state: unconfirmed ? 'pending' : 'failed' }
}

export function validDraftId(id) {
  if (typeof id === 'string') return /^[A-Za-z0-9_-]{1,100}$/.test(id) && !/^(?:0+|-\d+)$/.test(id)
  return Number.isSafeInteger(id) && id > 0
}

export function checkDraftResult(result, remoteId, coverStatus) {
  if (!result.success || !result.postId) {
    // 上游会把保存请求的空响应或非 JSON 响应包装成普通失败。
    if (!result.error || /Unexpected .*JSON|not valid JSON|响应不是有效 JSON|无效响应/i.test(result.error)) {
      return draftFailure('未确认保存结果，请先核对平台草稿箱', remoteId, coverStatus, true)
    }
    return draftFailure(safeMessage(result.error), remoteId, coverStatus)
  }
  if (!validDraftId(result.postId) || (remoteId && String(result.postId) !== remoteId)) {
    return draftFailure('平台返回的稿件编号无法确认，请核对草稿后再重试', remoteId, coverStatus, true)
  }
  return null
}
