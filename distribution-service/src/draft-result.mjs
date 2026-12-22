export function safeMessage(message) {
  const detail = String(message || '操作失败')
  // HTTP 库的异常可能附带整段请求头、签名 URL、响应正文或多行调用日志。
  if (/headers?\.|invalid header|cookie|session[_-]?id|authorization|bearer\s|(?:token|secret|signature|key|csrf)\s*["']?\s*[:=]/i.test(detail)) {
    return '平台请求异常，敏感信息已隐藏'
  }
  return detail.split(/[\r\n]/, 1)[0].replace(/https?:\/\/[^\s"'<>]+/gi, '[URL]').slice(0, 300)
}

export function draftFailure(message, remoteId, coverStatus, uncertain = false) {
  const result = { remoteId, coverStatus, message }
  if (/验证码|未登录|重新登录|登录态超时|请先登录|captcha|unauthorized/i.test(message)) {
    return { ...result, state: 'needs_auth', message: '请在平台完成验证并重新授权，再单独重试' }
  }
  if (/封面|cover (?:image )?(?:is )?(?:missing|required|invalid)/i.test(message)) {
    const next = remoteId ? '请核对已有草稿后重试' : '未创建稿件，请补充封面后重试'
    return { ...result, state: 'pending', coverStatus: 'failed', message: '封面未成功，' + next }
  }
  const unconfirmed = uncertain || remoteId || /timeout|timed out|ECONNRESET|未返回稿件 ID/i.test(message)
  return { ...result, state: unconfirmed ? 'pending' : 'failed' }
}
