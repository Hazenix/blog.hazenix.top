import assert from 'node:assert/strict'
import test from 'node:test'
import { createFormulaRenderer, formulaSvg } from '../src/formula.mjs'

test('本机生成可渲染的 SVG 公式', () => {
  const html = formulaSvg('x^2 + y^2', false)
  assert.match(html, /<svg/)
  assert.match(html, /<path/)
})

test('无需浏览器即可把公式渲染成 PNG', async () => {
  const dataUri = await createFormulaRenderer()('x^2 + y^2', false)
  const image = Buffer.from(dataUri.split(',')[1], 'base64')
  assert.match(dataUri, /^data:image\/png;base64,/)
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.ok(image.readUInt32BE(16) > 0)
  assert.ok(image.readUInt32BE(20) > 0)
})
