import assert from 'node:assert/strict'
import test from 'node:test'
import { commentIdFromHash, commentLocation } from '../src/utils/commentLink.js'

test('留言板、文章和手记的链接指向评论本身，回复保留自己的编号', () => {
  for (const articleId of [1, '1']) {
    assert.deepEqual(commentLocation({ articleId, id: 9 }), { name: 'MessageBoard', hash: '#comment-9' })
  }
  const link = commentLocation({ articleId: 17, id: 52, parentId: 49 })
  assert.deepEqual(link, { name: 'ArticleDetail', params: { id: 17 }, hash: '#comment-52' })
  assert.equal(commentIdFromHash(link.hash), '52')
})

test('正文标题和无效锚点不触发评论定位', () => {
  for (const hash of ['', '#intro', '#comment-', '#comment-12-extra']) {
    assert.equal(commentIdFromHash(hash), undefined)
  }
})
