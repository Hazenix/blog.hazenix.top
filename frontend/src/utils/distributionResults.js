// 平台编号可能超出 JS 安全整数。历史记录有时只保存了编辑地址。
const editors = {
  zhihu: ['https://zhuanlan.zhihu.com/p/', '/edit'],
  aliyun: ['https://developer.aliyun.com/article/new?edit=', ''],
  csdn: ['https://editor.csdn.net/md?articleId=', ''],
  juejin: ['https://juejin.cn/editor/drafts/', ''],
  x: ['https://x.com/compose/articles/edit/', ''],
}
export function validDraftId(platform, id) {
  return typeof id === 'string' && /^[1-9]\d{0,29}$/.test(id) && (platform !== 'x' || id.length <= 19)
}

export function draftLink({ platform, state, remoteId, remoteUrl }) {
  // 公众号的编辑地址含临时登录参数，只打开后台。
  if (platform === 'weixin') return { href: 'https://mp.weixin.qq.com/', label: '前往公众号后台' }
  if (!Object.hasOwn(editors, platform)) return null
  const [prefix, suffix] = editors[platform]
  let id = remoteId
  if (!id && typeof remoteUrl === 'string' && remoteUrl.startsWith(prefix) && remoteUrl.endsWith(suffix)) {
    id = remoteUrl.slice(prefix.length, remoteUrl.length - suffix.length)
  }
  if (validDraftId(platform, id)) {
    return { href: prefix + id + suffix, label: state === 'draft' ? '查看草稿' : '查看平台稿件' }
  }
  if (platform === 'x') return { href: 'https://x.com/compose/articles', label: '打开 X 文章草稿箱' }
  if (platform === 'zhihu') {
    return { href: 'https://www.zhihu.com/creator/manage/creation/draft?type=article', label: '打开知乎文章草稿箱' }
  }
  if (platform === 'aliyun') {
    return { href: 'https://developer.aliyun.com/article/new', label: '前往阿里云编辑器核对草稿箱' }
  }
  return null
}

export const optionalCover = platform => platform === 'zhihu' || platform === 'aliyun' || platform === 'x'

export function canRetry(record) {
  if (['failed', 'pending', 'needs_auth'].includes(record.state)) return true
  return record.state === 'draft' && (record.message?.includes('正文图片转存失败') === true ||
    (!optionalCover(record.platform) && record.coverStatus === 'failed'))
}
