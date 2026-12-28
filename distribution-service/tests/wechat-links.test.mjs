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

test('裸网址仅显示一次，其他链接文字仍保留目标地址', () => {
  const url = 'https://example.org/doc?x=1&amp;y=2'
  assert.equal(keepExternalLinkText('<a href="' + url + '">' + url + '</a>'), url)
  assert.equal(keepExternalLinkText('<a href="https://example.org/">https://example.org</a>'), 'https://example.org')
  assert.equal(keepExternalLinkText('<a href="' + url + '">https://other.test</a>'), 'https://other.test（' + url + '）')
  assert.equal(keepExternalLinkText('<a href="' + url + '">https://</a>'), 'https://（' + url + '）')
  assert.equal(keepExternalLinkText('<a href="' + url + '"><strong>原文</strong></a>'), '<strong>原文</strong>（' + url + '）')
})
