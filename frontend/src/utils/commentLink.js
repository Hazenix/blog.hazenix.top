export function commentLocation({ articleId, id }) {
  const hash = `#comment-${id}`
  return String(articleId) === '1'
    ? { name: 'MessageBoard', hash }
    : { name: 'ArticleDetail', params: { id: articleId }, hash }
}

export function commentIdFromHash(hash) {
  return hash.match(/^#comment-(\d+)$/)?.[1]
}
