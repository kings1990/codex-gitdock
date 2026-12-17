import { t, localMessage } from './i18n.mjs'
import { preference } from './preferences.mjs'
import { button, el, toolButton, displayPath, bindListKeys, createReviewTree, fileIcon, parsePatch, codeView } from './view.mjs'

function pushMatch(name, query) {
  const text = name.toLowerCase()
  const start = text.indexOf(query)
  if (start >= 0) return [[start, start + query.length]]
  const ranges = []
  let end = 0
  for (const char of query) {
    const index = text.indexOf(char, end)
    if (index < 0) return
    if (ranges.length && index === end) ranges.at(-1)[1] += char.length
    else ranges.push([index, index + char.length])
    end = index + char.length
  }
  return ranges
}

export function pushTargetField(input, refs, remote, reset) {
  const prefix = remote + '/'
  const branches = refs.filter(r => r.type === 'remotes' && r.name.startsWith(prefix))
    .map(r => r.name.slice(prefix.length)).filter(name => name !== 'HEAD')
  const field = el('div', 'push-target grow')
  const list = el('div', 'push-suggestions scroll')
  list.id = 'pushSuggestions'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', t('目标分支'))
  input.autocomplete = 'off'
  input.spellcheck = false
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', list.id)
  field.append(input, list)
  let active

  function close() {
    active = null
    list.hidden = true
    list.replaceChildren()
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }

  function highlight(option) {
    active?.setAttribute('aria-selected', 'false')
    active = option
    active.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', active.id)
    active.scrollIntoView?.({ block: 'nearest' })
  }

  function suggest() {
    close()
    const query = input.value.trim().toLowerCase()
    if (!query) return
    const starts = [], contains = [], fuzzy = []
    const limit = 100
    for (const name of branches) {
      const ranges = pushMatch(name, query)
      if (!ranges) continue
      const group = ranges.length > 1 ? fuzzy : ranges[0][0] ? contains : starts
      if (group.length < limit) group.push({ name, ranges })
      if (starts.length === limit) break
    }
    for (const { name, ranges } of starts.concat(contains, fuzzy).slice(0, limit)) {
      const option = el('div', 'truncate')
      option.id = 'pushOption' + list.childElementCount
      option.title = name
      option.setAttribute('role', 'option')
      let end = 0
      for (const [from, to] of ranges) {
        option.append(name.slice(end, from), el('mark', '', name.slice(from, to)))
        end = to
      }
      option.append(name.slice(end))
      option.onclick = () => {
        input.value = name
        close()
        reset()
      }
      list.append(option)
    }
    if (!list.childElementCount) return
    list.hidden = false
    input.setAttribute('aria-expanded', 'true')
    highlight(list.firstElementChild)
  }

  list.onmousedown = event => event.preventDefault()
  input.onblur = close
  function onInput(event) {
    reset({ typing: true, composing: event.isComposing })
    if (event.isComposing) close()
    else suggest()
  }
  input.addEventListener('input', onInput)
  input.addEventListener('compositionend', onInput)
  input.onkeydown = event => {
    if (event.isComposing) return
    const { key } = event
    if (!active && key === 'ArrowDown') suggest()
    else if (!active) return
    else if (key === 'ArrowDown') highlight(active.nextElementSibling || list.firstElementChild)
    else if (key === 'ArrowUp') highlight(active.previousElementSibling || list.lastElementChild)
    else if (key === 'Enter') active.click()
    else if (key === 'Escape') close()
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  close()
  return field
}

async function pushDiff(review, node, path, scope, read) {
  const viewer = el('div', 'push-diff')
  const header = el('div', 'diff-header')
  const back = button(t('返回列表'), 'left', () => {
    viewer.remove()
    node.focus()
  }, t('返回列表'))
  const label = el('strong', 'grow truncate', displayPath(path))
  label.title = path
  header.append(back, fileIcon(path), label, el('code', 'truncate', scope))
  const body = el('div', 'push-content grow')
  body.append(el('div', 'empty', t('正在读取差异…')))
  viewer.append(header, body)
  review.append(viewer)
  back.focus()
  viewer.onkeydown = event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    back.click()
  }
  try {
    const { patch, truncated } = await read()
    if (!viewer.isConnected) return
    const text = patch.slice(0, 240000).split('\n', 3500).join('\n')
    const { lines, plus, minus } = parsePatch(text)
    const unified = toolButton(t('统一差异'), 'lines', () => render(unified))
    const split = toolButton(t('并排差异'), 'columns', () => render(split))
    const raw = toolButton(t('原始补丁'), 'file', () => render(raw))
    raw.hidden = !!truncated || !patch
    const modes = el('div', 'diff-modes')
    modes.append(unified, split, raw)
    header.append(el('b', 'positive', '+' + plus), el('b', 'negative', '−' + minus), modes)
    function render(mode, remember = true) {
      if (remember && mode !== raw) preference('push.split', mode === split)
      for (const option of modes.children) option.setAttribute('aria-pressed', String(option === mode))
      if (mode === raw) return body.replaceChildren(el('pre', 'code scroll grow', patch))
      body.replaceChildren(lines.length ? codeView(lines, mode === split).content : el('div', 'empty', t('没有可显示的文本差异')))
      if (truncated || text.length < patch.length) body.append(el('div', 'banner', t('仅预览前 3,500 行或 24 万字符，统计不完整。')))
    }
    render(preference('push.split') ? split : unified, false)
  } catch (err) {
    body.replaceChildren(el('div', 'empty danger', localMessage(err.message)))
  }
}

export function pushReview(api, result, route, project, rangeHistory) {
  const { base, tip, count } = result
  const range = (base ? base.slice(0, 9) : '∅') + ' → ' + tip.slice(0, 9)
  const review = el('div', 'push-review')
  const left = el('div', 'push-commits')
  const right = el('div', 'push-files')
  const heading = el('div', 'row push-bar')
  heading.append(el('strong', 'grow truncate', t('待推送提交 · {0}', count)), el('code', 'hint', range))
  const branch = button(route, 'branch', () => select(branch))
  branch.className = 'push-route'
  branch.append(el('span', 'truncate', route))
  const history = el('div', 'scroll grow')
  history.append(...rangeHistory(result, ({ hash, subject, author }) => {
    const row = button(subject + ' · ' + author + ' · ' + hash, 'commit', () => select(row, hash))
    row.className = 'push-commit'
    row.setAttribute('aria-pressed', 'false')
    row.append(el('span', 'grow truncate', subject), el('small', 'truncate', author), el('code', '', hash.slice(0, 8)))
    return row
  }))
  left.append(heading, branch, history)
  bindListKeys(left, '.push-route, .push-commit')

  const toolbar = el('div', 'row push-bar')
  const title = el('strong', 'grow truncate')
  title.setAttribute('aria-live', 'polite')
  const grouping = el('select')
  grouping.setAttribute('aria-label', t('分组与显示'))
  grouping.add(new Option(t('目录'), 'directory'))
  grouping.add(new Option(t('模块'), 'module'))
  grouping.add(new Option(t('平铺'), 'flat'))
  grouping.value = preference('push.grouping') || 'directory'
  const tree = el('div', 'push-tree review-tree grow scroll')
  const diff = toolButton(t('查看差异'), 'columns', () => selected?.open())
  const fold = toolButton('', 'collapse')
  const drawFiles = createReviewTree(tree, fold, bindFile)
  bindListKeys(tree, '.file-row button')
  toolbar.append(title, diff, grouping, fold)
  right.append(toolbar, tree, el('small', 'push-help', t('双击文件或按 Enter 查看差异')))
  review.append(left, right)

  let active, selected
  function bindFile(node, { path }, row) {
    node.onclick = () => {
      selected?.row.classList.remove('active')
      row.classList.add('active')
      selected = { row, open }
      diff.disabled = false
    }
    function open() {
      const { hash } = active
      pushDiff(review, node, path, hash ? hash.slice(0, 9) : range, () =>
        hash ? api('diff', { hash, path }) : api('rangeDiff', { base, tip, path }))
    }
    node.ondblclick = open
    node.onkeydown = event => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      if (!event.repeat) open()
    }
  }

  async function render() {
    const view = active
    const { hash, files } = view
    const token = ++view.renderId
    selected = null
    diff.disabled = true
    drawFiles([], 'flat', project)
    if (!files.length) {
      tree.append(el('div', 'empty', hash ? t('此提交没有文件变化') : t('没有累计文件变更')))
      return
    }
    const modules = grouping.value === 'module'
    if (modules && !view.roots) {
      tree.textContent = t('正在读取…')
      try {
        const { roots } = await api('moduleRoots', { hash: hash || tip })
        if (active !== view || token !== view.renderId || !tree.isConnected) return
        view.roots = roots
        tree.replaceChildren()
      } catch (err) {
        if (active === view && token === view.renderId) tree.textContent = localMessage(err.message)
        return
      }
    }
    drawFiles(files, grouping.value, project, view.roots)
  }

  async function select(row, hash) {
    active?.row.setAttribute('aria-pressed', 'false')
    row.setAttribute('aria-pressed', 'true')
    const view = { row, hash, files: result.files, renderId: 0 }
    active = view
    if (hash) {
      selected = null
      grouping.disabled = diff.disabled = fold.disabled = true
      title.title = title.textContent = hash.slice(0, 9)
      tree.textContent = t('正在读取…')
      try {
        const { files } = await api('detail', { hash })
        if (active !== view || !tree.isConnected) return
        view.files = files
      } catch (err) {
        if (active === view) tree.textContent = localMessage(err.message)
        return
      }
    }
    grouping.disabled = false
    title.title = title.textContent = hash ? hash.slice(0, 9) + ' · ' + t('{0} 个文件', view.files.length)
      : t('累计差异 · {0} 个文件', view.files.length)
    render()
  }
  grouping.onchange = () => {
    preference('push.grouping', grouping.value)
    render()
  }
  select(branch)
  return review
}
