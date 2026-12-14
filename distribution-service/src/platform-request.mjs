const safeRemoteId = /^[A-Za-z0-9_-]{1,100}$/

/** 在上游草稿适配器发请求前替换创建操作，确保再次同步不会重复建稿。 */
export function configurePlatformRequests(runtime, platform, remoteId, coverUrl, article = {}, settings = {}, onCreated) {
  if (remoteId && !safeRemoteId.test(remoteId)) throw new Error('无效的平台稿件 ID')
  settings ||= {}
  const originalFetch = runtime.fetch.bind(runtime)
  runtime.fetch = async (url, options = {}) => {
    let requestUrl = url
    let requestOptions = options
    if (platform === 'csdn' && url.includes('/mdeditor/saveArticle') && options.body) {
      const body = JSON.parse(options.body)
      if (remoteId) {
        body.id = remoteId
        body.is_new = 0
      }
      if (coverUrl) body.cover_images = [coverUrl]
      body.tags = Array.isArray(article.tags) ? article.tags.join(',') : ''
      body.categories = settings.category || article.category || ''
      requestOptions = { ...options, body: JSON.stringify(body) }
    }
    if (platform === 'zhihu' && remoteId && url.endsWith('/api/articles/drafts') && options.method === 'POST') {
      return new Response(JSON.stringify({ id: remoteId }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (platform === 'juejin' && remoteId && url.endsWith('/article_draft/create') && options.body) {
      requestUrl = url.replace('/article_draft/create', '/article_draft/update')
      const body = JSON.parse(options.body)
      body.id = remoteId
      body.category_id = settings.categoryId || body.category_id
      body.tag_ids = Array.isArray(settings.tagIds) ? settings.tagIds : body.tag_ids
      requestOptions = { ...options, body: JSON.stringify(body) }
      const response = await originalFetch(requestUrl, requestOptions)
      const result = await response.json()
      if (result.err_no === 0 && !result.data?.id) result.data = { ...result.data, id: remoteId }
      return new Response(JSON.stringify(result), { status: response.status, headers: { 'Content-Type': 'application/json' } })
    }
    if (platform === 'juejin' && url.endsWith('/article_draft/create') && options.body) {
      const body = JSON.parse(options.body)
      body.category_id = settings.categoryId || body.category_id
      body.tag_ids = Array.isArray(settings.tagIds) ? settings.tagIds : body.tag_ids
      requestOptions = { ...options, body: JSON.stringify(body) }
    }
    if (platform === 'aliyun' && remoteId && url.includes('/articleDraft/putDraft') && options.body) {
      if (!/^[1-9]\d*$/.test(remoteId)) throw new Error('无效的阿里云稿件 ID')
      requestOptions = { ...options, body: JSON.stringify({ ...JSON.parse(options.body), aid: Number(remoteId) }) }
    }
    if (platform === 'weixin' && remoteId && url.includes('/operate_appmsg') && url.includes('sub=create')) {
      requestUrl = url.replace('sub=create', 'sub=update')
      const body = new URLSearchParams(options.body)
      body.set('AppMsgId', remoteId)
      requestOptions = { ...options, body }
      const response = await originalFetch(requestUrl, requestOptions)
      const result = await response.json()
      if (!result.appMsgId && (result.ret === 0 || result.base_resp?.ret === 0)) result.appMsgId = remoteId
      return new Response(JSON.stringify(result), { status: response.status, headers: { 'Content-Type': 'application/json' } })
    }
    const response = await originalFetch(requestUrl, requestOptions)
    if (!remoteId && onCreated && response.ok) {
      const creating = (
        (platform === 'csdn' && url.includes('/mdeditor/saveArticle')) ||
        (platform === 'zhihu' && url.endsWith('/api/articles/drafts')) ||
        (platform === 'juejin' && url.endsWith('/article_draft/create')) ||
        (platform === 'aliyun' && url.includes('/articleDraft/putDraft')) ||
        (platform === 'weixin' && url.includes('/operate_appmsg') && url.includes('sub=create'))
      )
      if (creating) {
        const result = await response.clone().json().catch(() => null)
        const accepted = platform === 'csdn' ? result?.code === 200
          : platform === 'juejin' ? result?.err_no === 0
            : platform === 'aliyun' ? result?.success === true
              : platform === 'weixin' ? !!result?.appMsgId : !!result?.id
        const id = platform === 'csdn' ? result?.data?.id
          : platform === 'zhihu' ? result?.id
            : platform === 'juejin' ? result?.data?.id
              : platform === 'aliyun' ? result?.data?.aid
                : result?.appMsgId
        if (accepted && id) await onCreated(String(id))
      }
    }
    return response
  }
}
