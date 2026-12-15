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
