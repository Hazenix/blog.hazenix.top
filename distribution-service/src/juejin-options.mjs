// 公开选项按平台顺序返回。短时缓存，平台异常时仍可使用上次成功的列表。
let cached = {}
let expires = 0

export async function juejinOptions(fetcher = fetch) {
  if (Date.now() < expires) return cached
  // 首次加载各平台适配器可能占满请求时间。只补查缺失的列表一次。
  await loadOptions(fetcher)
  if (!cached.categories || !cached.tags) await loadOptions(fetcher, cached)
  return cached
}

async function loadOptions(fetcher, available = {}) {
  const signal = AbortSignal.timeout(3500)
  async function query(path, project, body) {
    const response = await fetcher('https://api.juejin.cn/tag_api/v1/' + path, {
      signal,
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    const result = await response.json()
    if (!response.ok || result.err_no !== 0 || !Array.isArray(result.data)) return
    const items = result.data.map(project).filter(({ value, label }) =>
      typeof value === 'string' && /^\d+$/.test(value) && typeof label === 'string' && label.trim())
    if (items.length) return items
  }
  const [categories, tags] = await Promise.all([
    available.categories || query('query_category_briefs', item => ({
      value: item.category_id, label: item.category_name,
    })).catch(() => null),
    // shortcut: 目前一页可取全量标签，超过 1000 个时需按 cursor 翻页。
    available.tags || query('query_tag_list', item => ({
      value: item.tag_id,
      label: typeof item.tag?.tag_name === 'string' ? item.tag.tag_name.trim() : '',
      alias: typeof item.tag?.tag_alias === 'string' ? item.tag.tag_alias : '',
    }), { cursor: '0', limit: 1000, sort_type: 1 }).catch(() => null),
  ])
  cached = { categories: categories || cached.categories, tags: tags || cached.tags }
  if (categories && tags) expires = Date.now() + 3_600_000
}
