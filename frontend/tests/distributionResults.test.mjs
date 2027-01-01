import assert from 'node:assert/strict'
import test from 'node:test'
import { draftLink, canRetry } from '../src/utils/distributionResults.js'

test('稿号保持字符串，优先于不匹配的旧地址，拒绝其他域名和缺失的编号', () => {
  const row = { platform: 'zhihu', remoteId: '9223372036854775809', state: 'draft', remoteUrl: 'https://zhuanlan.zhihu.com/p/9/edit' }
  assert.equal(draftLink(row).href, 'https://zhuanlan.zhihu.com/p/9223372036854775809/edit')
  assert.equal(draftLink({ ...row, remoteId: null }).href, row.remoteUrl)
  const inbox = 'https://www.zhihu.com/creator/manage/creation/draft?type=article'
  for (const remoteId of ['0', '01', '1#/', '4/5', 9223372036854776000, '', null]) {
    assert.equal(draftLink({ ...row, remoteId, remoteUrl: 'https://zhuanlan.zhihu.com.example.org/p/42/edit' }).href, inbox)
  }
  assert.equal(draftLink({ platform: 'weixin', remoteUrl: 'https://mp.weixin.qq.com/?token=demo' }).href, 'https://mp.weixin.qq.com/')
  assert.equal(draftLink({ platform: 'other', remoteUrl: 'javascript:alert(1)' }), null)
})

test('知乎和阿里云不因封面单独重试，真实失败或正文图片丢失仍可重试', () => {
  for (const platform of ['zhihu', 'aliyun']) {
    const row = { platform, state: 'draft', coverStatus: 'failed' }
    assert.equal(canRetry(row), false)
    assert.equal(canRetry({ ...row, coverStatus: 'unsupported' }), false)
    assert.equal(canRetry({ ...row, message: '1 张正文图片转存失败' }), true)
    for (const state of ['pending', 'failed', 'needs_auth']) assert.equal(canRetry({ ...row, state }), true)
  }
  assert.equal(canRetry({ platform: 'csdn', state: 'draft', coverStatus: 'failed' }), true)
})

test('X 回执仅允许合法编辑地址，单平台重试沿用原稿号', () => {
  const row = { platform: 'x', state: 'pending', remoteUrl: 'https://x.com.example.org/compose/articles/edit/42' }
  const remoteId = '9223372036854775809'
  assert.equal(draftLink({ ...row, remoteId }).href, 'https://x.com/compose/articles/edit/' + remoteId)
  for (const invalid of [undefined, remoteId + '0', '123/', 123]) {
    assert.equal(draftLink({ ...row, remoteId: invalid }).href, 'https://x.com/compose/articles')
  }
  for (const state of ['pending', 'failed', 'needs_auth']) {
    assert.equal(canRetry({ ...row, state }), true)
    assert.equal(canRetry({ ...row, state, remoteId }), true)
  }
  assert.equal(canRetry({ ...row, state: 'draft', coverStatus: 'failed' }), false)
})
