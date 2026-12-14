import assert from 'node:assert/strict'
import test from 'node:test'
import { keepExternalLinkText } from '../src/wechat-links.mjs'

test('公众号稿件保留站外链接的可见 URL', () => {
  const html = '<p><a href="https://blog.hazenix.top/article/a?x=1&amp;y=2">原文</a></p>'
  assert.match(keepExternalLinkText(html), /原文（https:\/\/blog.hazenix.top\/article\/a/)
  assert.doesNotMatch(keepExternalLinkText(html), /<a /)
})

test('公众号链接保持可点击，伪装域名不放行', () => {
  assert.match(keepExternalLinkText('<a href="https://mp.weixin.qq.com/s/1">微信</a>'), /<a href=/)
  assert.doesNotMatch(keepExternalLinkText('<a href="https://mp.weixin.qq.com.evil.test/a">伪装</a>'), /<a href=/)
})
