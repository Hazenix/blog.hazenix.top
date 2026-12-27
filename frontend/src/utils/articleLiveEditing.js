export function imageUploadError(file) {
  if (!file.type.startsWith('image/')) return '只能上传图片文件!'
  if (!file.size) return '图片文件为空，请重新选择!'
  if (file.size >= 10 * 1024 * 1024) return '图片大小不能超过 10MB!'
}

// 只读 Toast UI 已解析的节点，不把 HTML 或预览结果写回 Markdown。
function* descendants(root) {
  const walker = root.walker()
  for (let step = walker.next(); step; step = walker.next()) {
    if (step.entering) yield step.node
  }
}

function renderTable(table, doc) {
  const element = document.createElement('table')
  let row
  for (const node of descendants(table)) {
    if (node.type === 'tableRow') row = element.insertRow()
    if (node.type === 'tableCell' && !node.ignored) {
      const [[line, start], [, end]] = node.sourcepos
      const cell = document.createElement(row.rowIndex ? 'td' : 'th')
      cell.textContent = doc.child(line - 1).textContent.slice(start - 1, end).trim()
      cell.dataset.line = line
      cell.dataset.column = start
      row.append(cell)
    }
  }
  return element
}

function renderImage(node) {
  const image = document.createElement('img')
  image.alt = node.firstChild?.literal || '图片'
  image.referrerPolicy = 'no-referrer'
  image.src = node.destination
  return image
}

function formatDocument(doc, root, Decoration) {
  const starts = [0]
  doc.forEach((line, offset) => starts.push(offset + 1))
  const decorations = []
  const tables = []
  const inline = []
  for (const node of descendants(root)) {
    if (!node.sourcepos) continue
    const [[line, column], [lastLine, end]] = node.sourcepos
    const from = starts[line] + column - 1
    const to = starts[lastLine] + end
    if (node.type === 'image' && from <= tables.at(-1)?.to) continue
    if (['strong', 'emph', 'strike', 'link', 'code', 'image'].includes(node.type)) {
      inline.push({ from, to })
    }
    if (node.type === 'heading' && node.headingType === 'atx') {
      decorations.push(Decoration.inline(from, Math.min(to, from + node.level + 1), { class: 'md-prefix' }))
    } else if (node.type === 'item' && node.listData.type === 'bullet') {
      const { task, checked } = node.listData
      const marker = task ? (checked ? '☑' : '☐') : '•'
      decorations.push(Decoration.inline(from, from + (task ? node.listData.padding + 3 : 1), {
        class: 'list-marker', 'data-marker': marker
      }))
    } else if (node.type === 'blockQuote') {
      for (let index = line; index <= lastLine; index++) {
        const prefix = doc.child(index - 1).textContent.match(/^ *> ?/)
        if (prefix) decorations.push(Decoration.inline(starts[index], starts[index] + prefix[0].length, { class: 'md-prefix' }))
      }
    } else if (node.type === 'table' || node.type === 'image') {
      const isTable = node.type === 'table'
      if (isTable) tables.push({ from, to })
      else if (!node.destination || !/^(?:https?:\/\/|\/|\.\.?\/)/i.test(node.destination)) continue
      decorations.push(Decoration.inline(from, to, { class: 'md-prefix' }))
      decorations.push(Decoration.widget(from, () => {
        const preview = document.createElement('span')
        preview.className = 'md-preview'
        preview.dataset.line = line
        preview.dataset.column = column
        preview.append(isTable ? renderTable(node, doc) : renderImage(node))
        return preview
      }, { key: line + ':' + column + ':' + doc.textBetween(from, to, '\n'), marks: [] }))
    }
  }
  return { decorations, tables, inline }
}

// 行号和列号从 1 开始。表格跨行，光标进入任一单元格时展开整个表格。
export function articleLiveEditing({ instance, pmState: { Plugin, Selection }, pmView: { Decoration, DecorationSet } }, { onUnavailable }) {
  let previousDoc, formatted
  let loading = true
  instance.on('load', () => {
    loading = false
    if (!instance.toastMark?.getRootNode) onUnavailable()
    // 单栏不生成第二份预览 DOM，也不向隐藏的面板同步滚动。
    instance.off('updatePreview')
    instance.exec('toggleScrollSync', { active: false })
  })
  return {
    markdownPlugins: [() => new Plugin({
      // 首次回填不能并入用户的第一次撤销，否则快速输入后撤销会清空旧稿。
      filterTransaction(transaction) {
        if (loading) transaction.setMeta('addToHistory', false)
        return true
      },
      props: {
        attributes: () => ({
          role: 'textbox', 'aria-label': '文章正文', 'aria-multiline': 'true',
          class: instance.toastMark?.getRootNode ? 'live-markdown' : ''
        }),
        handleDOMEvents: {
          drop(view, event) {
            const image = Array.from(event.dataTransfer?.files ?? []).find(file => file.type.startsWith('image/'))
            if (!image || imageUploadError(image)) return false
            // Toast UI 上传时读取当前选区，先将光标放到图片实际落点。
            const hit = view.posAtCoords({ left: event.clientX, top: event.clientY })
            const position = hit?.pos ?? view.state.selection.to
            view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(position))))
            return false
          },
          mousedown(view, event) {
            const target = event.target.closest('[data-line]')
            if (!target) return false
            event.preventDefault()
            instance.setSelection([Number(target.dataset.line), Number(target.dataset.column)])
            view.focus()
            return true
          }
        },
        decorations({ doc, selection }) {
          if (previousDoc !== doc) {
            // ToastMark 是编辑器内部解析器，升级后缺失时仍可使用源码编辑。
            const root = instance.toastMark?.getRootNode?.()
            if (!root) return DecorationSet.empty
            formatted = formatDocument(doc, root, Decoration)
            previousDoc = doc
          }
          const { from, to } = selection
          const table = formatted.tables.find(range => from >= range.from && from <= range.to)
          const result = [...formatted.decorations]
          const token = formatted.inline.find(range => from >= range.from && from <= range.to)
          if (token) result.push(Decoration.inline(token.from, token.to, { class: 'editing-token' }))
          doc.nodesBetween(table?.from ?? from, table?.to ?? to, (line, pos) => {
            result.push(Decoration.node(pos, pos + line.nodeSize, { class: 'editing-line' }))
            return false
          })
          return DecorationSet.create(doc, result)
        }
      }
    })]
  }
}
