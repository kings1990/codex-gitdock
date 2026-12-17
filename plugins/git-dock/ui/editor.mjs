import { codeMirror } from './codemirror.mjs'
import { createEditorDiff } from './editor-diff.mjs'
import { el, button, toolButton, setTip, syncColumns } from './view.mjs'
import { t } from './i18n.mjs'

const cm = codeMirror
const inlineTheme = cm.EditorView.theme({
  '.cm-inlineChangedLine': { backgroundColor: 'transparent' },
  '.cm-inlineChangedLine .cm-changedText': { color: 'var(--green)', background: '#36ae7645' },
  '.cm-inlineChangedLine .cm-deletedText': { color: 'var(--red)', background: '#ff657b42' }
})
const parsers = {
  xml: cm.xml, html: cm.html, htm: cm.html, svg: cm.xml, vue: cm.html,
  js: cm.javascript, jsx: cm.javascript, mjs: cm.javascript, cjs: cm.javascript,
  ts: cm.typescript, tsx: cm.typescript, json: cm.json, css: cm.css, sql: cm.standardSQL,
  c: cm.c, h: cm.c, cpp: cm.cpp, hpp: cm.cpp, cs: cm.csharp, java: cm.java, kt: cm.kotlin, py: cm.python
}

export function bindEditLines(content, sources, open, editLine) {
  for (const [line, spans] of sources) {
    if (line.right) spans.at(-1).dataset.editLine = line.right
  }
  content.tabIndex = 0
  content.setAttribute('role', 'region')
  content.setAttribute('aria-label', t('编辑工作区文件'))
  content.setAttribute('aria-keyshortcuts', 'Enter')
  content.onkeydown = event => {
    if (event.target !== content || event.key !== 'Enter' || event.isComposing || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    open(editLine)
  }
  content.onclick = event => {
    const span = event.target.closest('[data-edit-line]')
    const selection = window.getSelection()
    if (!span || selection?.type === 'Range' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return
    let column = 0
    if (selection?.anchorNode && span.contains(selection.anchorNode)) {
      const range = document.createRange()
      range.setStart(span, 0)
      range.setEnd(selection.anchorNode, selection.anchorOffset)
      column = range.toString().length
    }
    open(Number(span.dataset.editLine), column, span.getBoundingClientRect().top)
  }
}

class EditorMarker extends cm.GutterMarker {
  constructor(value) {
    super()
    this.value = value
  }
  eq(other) { return this.value === other.value }
  toDOM() {
    if (typeof this.value === 'string') return document.createTextNode(this.value)
    // A gutter owns its marker DOM until the old viewport has been retired.
    const label = el('label')
    label.append(this.value)
    return label
  }
}

const chunksChanged = update => cm.getChunks(update.startState)?.chunks !== cm.getChunks(update.state)?.chunks

function originalNumbers() {
  return cm.gutter({
    class: 'cm-originalNumbers',
    lineMarkerChange: chunksChanged,
    lineMarker(view, line) {
      const { chunks } = cm.getChunks(view.state)
      const chunk = chunks.findLast(c => c.fromB <= line.from)
      if (chunk && !chunk.inline && line.from < chunk.toB) return new EditorMarker('')
      const delta = chunk ? chunk.left + chunk.removed - chunk.right - chunk.added : 0
      return new EditorMarker(String(view.state.doc.lineAt(line.from).number + delta))
    },
    widgetMarker(view, widget, block) {
      const chunk = cm.getChunks(view.state).chunks.find(c => c.fromB === block.from)
      if (!chunk?.removed || chunk.inline) return
      return new EditorMarker(Array.from({ length: chunk.removed }, (_, i) => chunk.left + i + 1).join('\n'))
    }
  })
}

function changeGutter(diffConfig, checks, split, left) {
  if (!checks) return []
  function marker(view, pos, deletion) {
    const { chunks } = cm.getChunks(view.state)
    if (!diffConfig.isSaved(chunks)) return null
    const i = chunks.findIndex(c => (left ? c.fromA : c.fromB) === pos && (c.added === 0) === deletion)
    return i < 0 ? null : new EditorMarker(checks[i])
  }
  return cm.gutter({
    class: 'cm-changeChecks',
    lineMarkerChange: chunksChanged,
    lineMarker: (view, line) => marker(view, line.from, left),
    widgetMarker: (view, widget, block) => split ? null : marker(view, block.from, true)
  })
}

export function createFileEditor({ path, text, original, changes, checks, line, column, top, save, close, changed }) {
  const host = el('div', 'file-editor grow')
  const status = el('span')
  const positive = el('b', 'positive'), negative = el('b', 'negative')
  const shortcut = navigator.platform.includes('Mac') ? '⌘S' : 'Ctrl+S'
  const submit = button('', 'check', () => save(view.state.doc.toString()), t('保存'))
  submit.className = 'save-file primary'
  submit.setAttribute('aria-keyshortcuts', 'Control+S Meta+S')
  const cancel = toolButton('', 'close', close)
  cancel.className = 'close-editor'
  const search = toolButton('', 'search', () => cm.openSearchPanel(view))
  search.className = 'diff-find'
  const nav = el('div', 'hunk-nav')
  function jump(command) {
    command(view)
    view.focus()
  }
  const prev = toolButton('', 'up', () => jump(cm.goToPreviousChunk))
  const next = toolButton('', 'down', () => jump(cm.goToNextChunk))
  prev.className = 'prev-hunk'
  next.className = 'next-hunk'
  nav.append(prev, next)

  const saved = cm.Text.of(text.split('\n'))
  const base = cm.Text.of(original.split('\n'))
  const diffConfig = createEditorDiff(saved, changes)
  const start = saved.line(Math.min(line, saved.lines))
  const anchor = start.from + Math.min(column, start.length)
  const ext = path.split('.').at(-1).toLowerCase()
  const parser = Object.hasOwn(parsers, ext) && parsers[ext]
  const language = parser ? cm.StreamLanguage.define(parser) : []
  const indent = /^(\t| {2,8})\S/m.exec(text)?.[1] || '  '
  let view, instance, dirty = false, saving = false, split, wrap, sync
  function update() {
    status.textContent = saving ? t('正在保存…') : dirty ? t('工作区 · 未保存') : t('工作区 · 编辑中')
    status.classList.toggle('caution', dirty)
    submit.disabled = !dirty || saving
    cancel.disabled = search.disabled = host.inert = saving
    nav.inert = saving
  }
  function counts(state) {
    const { chunks } = cm.getChunks(state)
    const prefix = chunks.some(c => !c.precise) ? '≈' : ''
    positive.textContent = prefix + '+' + chunks.reduce((sum, c) => sum + c.added, 0)
    negative.textContent = prefix + '−' + chunks.reduce((sum, c) => sum + c.removed, 0)
  }
  function edited(change) {
    if (!change.docChanged) return
    counts(change.state)
    const modified = !change.state.doc.eq(saved)
    if (dirty === modified) return
    dirty = modified
    update()
    changed()
  }
  function translateControls() {
    submit.title = t('保存到工作区') + ' · ' + shortcut
    submit.setAttribute('aria-label', submit.title)
    submit.lastChild.textContent = t('保存')
    setTip(cancel, t('退出编辑'))
    setTip(search, t('在差异中查找'))
    setTip(prev, t('上一处变更') + ' · Shift F7')
    setTip(next, t('下一处变更') + ' · F7')
    update()
    if (instance) display({ split, wrap, sync }, true)
  }
  function display(options, force = false) {
    sync = options.sync
    if (!force && instance && split === options.split && wrap === options.wrap) return
    split = options.split
    wrap = options.wrap
    const previous = view?.state
    const history = previous?.field(cm.historyField)
    instance?.destroy()
    const shared = [
      language, cm.syntaxHighlighting(cm.classHighlighter), cm.indentUnit.of(indent),
      wrap ? cm.EditorView.lineWrapping : [],
      cm.EditorState.phrases.of({
        Find: t('查找'), Replace: t('替换'), next: t('下一处'), previous: t('上一处'), all: t('全部'),
        'match case': t('区分大小写'), regexp: t('正则表达式'), 'by word': t('全词匹配'),
        replace: t('替换'), 'replace all': t('全部替换'), close: t('关闭')
      })
    ]
    const working = {
      doc: previous?.doc || saved,
      selection: previous?.selection || { anchor },
      extensions: [
        shared, split ? [] : originalNumbers(), cm.lineNumbers(), changeGutter(diffConfig, checks, split, false),
        cm.bracketMatching(), cm.history(),
        history ? cm.historyField.init(() => history) : [],
        cm.keymap.of([...cm.historyKeymap, ...cm.searchKeymap, ...cm.defaultKeymap, cm.indentWithTab]),
        cm.EditorView.contentAttributes.of({ 'aria-label': t('编辑工作区文件') + ' · ' + path }),
        cm.EditorView.updateListener.of(edited)
      ]
    }
    if (split) {
      instance = new cm.MergeView({
        parent: host, diffConfig,
        a: { doc: base, extensions: [shared, cm.lineNumbers(), changeGutter(diffConfig, checks, split, true),
          cm.EditorState.readOnly.of(true), cm.EditorView.editable.of(false)] },
        b: working
      })
      view = instance.b
      syncColumns([instance.a.scrollDOM, instance.b.scrollDOM], () => sync && !wrap)
    } else {
      working.extensions.push(inlineTheme, cm.unifiedMergeView({
        original: base, diffConfig, mergeControls: false, allowInlineDiffs: true
      }))
      instance = view = new cm.EditorView({ ...working, parent: host })
    }
    counts(view.state)
    const scroll = !previous && top != null
      ? { y: 'start', yMargin: Math.max(0, top - host.getBoundingClientRect().top) } : { y: 'center' }
    view.dispatch({ effects: cm.EditorView.scrollIntoView(view.state.selection.main.head, scroll) })
    view.focus()
  }
  translateControls()
  return {
    host, status, positive, negative, nav, submit, cancel, search, display, translateControls,
    get dirty() { return dirty },
    get saving() { return saving },
    setSaving(value) {
      saving = value
      update()
      if (!saving) view.focus()
    },
    destroy() { instance?.destroy() }
  }
}
