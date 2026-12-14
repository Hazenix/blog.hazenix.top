import { mathjax } from 'mathjax-full/js/mathjax.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import { SVG } from 'mathjax-full/js/output/svg.js'
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import { parseHTML } from 'linkedom'
import { Resvg } from '@resvg/resvg-js'

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
const mathDocument = mathjax.document('', {
  InputJax: new TeX({ packages: ['base', 'ams', 'newcommand'] }),
  OutputJax: new SVG({ fontCache: 'none' }),
})

export function formulaSvg(latex, display) {
  return adaptor.outerHTML(mathDocument.convert(latex, { display }))
}

/** 公式在 Node 进程内转成 PNG，发布时无需启动 Chromium。 */
export function createFormulaRenderer() {
  const cache = new Map()
  return async (latex, display) => {
    const cacheKey = `${display}:${latex}`
    if (cache.has(cacheKey)) return cache.get(cacheKey)
    const svg = parseHTML(formulaSvg(latex, display)).document.querySelector('svg')
    if (!svg) throw new Error('公式渲染失败')
    const widthInEx = Number.parseFloat(svg.getAttribute('width'))
    const heightInEx = Number.parseFloat(svg.getAttribute('height'))
    if (!Number.isFinite(widthInEx) || !Number.isFinite(heightInEx)) throw new Error('公式尺寸无效')
    // MathJax 用 ex 表示公式尺寸；固定换算为 2 倍分辨率，便于各平台清晰显示。
    svg.setAttribute('width', String(Math.min(4096, Math.max(16, Math.ceil(widthInEx * 16)))))
    svg.setAttribute('height', String(Math.min(4096, Math.max(16, Math.ceil(heightInEx * 16)))))
    svg.removeAttribute('style')
    const png = new Resvg(svg.outerHTML.replaceAll('currentColor', '#111111')).render().asPng()
    const dataUri = `data:image/png;base64,${png.toString('base64')}`
    cache.set(cacheKey, dataUri)
    return dataUri
  }
}
