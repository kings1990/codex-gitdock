import { t } from './i18n.mjs'

const icons = {
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  maximize: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  minimize: 'M10 4v6H4m16 0h-6V4m0 16v-6h6M4 14h6v6',
  settings: 'M9.8 3 10.4 1.8h3.2L14.6 5l2 .9 3-1 1.7 2.9-2.4 2.4v3.6l2.4 2.4-1.7 2.9-3-1-2 .9-1 3.2h-3.2l-1-3.2-2-.9-3 1-1.7-2.9 2.4-2.4v-3.6L2.7 7.8l1.7-2.9 3 1 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  star: 'm12 2 3 6.5 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3L7 14.5l-5-5 7-1z',
  merge: 'M6 8v8M18 8c0 5-12 3-12 8M9 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  cherry: 'M11 16a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0M22 17a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0M6.5 12Q13 10 14 3q0 6 3.5 10M14 3Q9 1 5 5q5 2 9-2Z',
  branchPlus: 'M6 3v12m12-4q0 7-9 7M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M14 6h8m-4-4v8',
  listPlus: 'M3 5h1m4 0h13M3 12h1m4 0h5M3 19h1m4 0h4m6-6v8m-4-4h8',
  move: 'M3 5h12M3 12h7M3 19h12m-1-7h8m-4-4 4 4-4 4',
  shelf: 'M4 3h16v18H4zM4 12h16M9 6h6M9 15h6',
  shelve: 'M4 5v16h16V5M4 14h16M9 17h6M12 2v9m-4-4 4 4 4-4',
  archive: 'M2 4h20v5H2zM4 9v11h16V9M9 13h6',
  stash: 'M3 14 5 7h2m10 0h2l2 7v7H3v-7h5l2 3h4l2-3h5M12 2v10m-3-3 3 3 3-3',
  undo: 'M4 4v7h7M4 11a9 9 0 1 1 2 8',
  edit: 'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  restore: 'M4 14v6h16v-6M12 16V3m-5 5 5-5 5 5',
  commitCheck: 'M2 12h3m14 0h3M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M9 12l2 2 4-4',
  commitPush: 'M2 15h3m8 0h2M13 15a4 4 0 1 1-8 0 4 4 0 1 1 8 0M19 19V4m-4 4 4-4 4 4',
  branch: 'M6 3v12m12-6c0 6-5 9-9 9 M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  up: 'm6 15 6-6 6 6', down: 'm6 9 6 6 6-6', right: 'm9 6 6 6-6 6', left: 'm15 6-6 6 6 6',
  commit: 'M2 12h5m10 0h5 M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  sparkles: 'M10 4c1 6 2 7 8 8-6 1-7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-8ZM19 2v6m-3-3h6M19 16v5m-2.5-2.5h5',
  history: 'M3 4v5h5m-5 0a9 9 0 1 1 1 8m8-10v6l4 2',
  refresh: 'M3 4v5h5 M21 20v-5h-5 M3 9a9 9 0 0 1 17-1m1 7a9 9 0 0 1-17 1',
  cloud: 'M6 18a5 5 0 0 1 0-10 7 7 0 0 1 13 2 4 4 0 0 1-1 8 M12 11v10m-3-3 3 3 3-3',
  download: 'M12 3v13m-5-5 5 5 5-5 M4 17v4h16v-4',
  upload: 'M12 16V3m-5 5 5-5 5 5 M4 17v4h16v-4',
  tree: 'M4 4h5v5H4z M6 9v9h8m-8-6h8m0-2h6v4h-6zm0 6h6v4h-6z',
  collapse: 'm7 3 5 5 5-5M7 21l5-5 5 5M5 12h14',
  expand: 'm7 8 5-5 5 5M7 16l5 5 5-5M5 12h14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18',
  folder: 'M3 6a1 1 0 0 1 1-1h6l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  file: 'M13 3H5v18h14V9z M13 3v6h6 M9 13h6m-6 4h4',
  tag: 'M3 3h9l9 9-9 9-9-9zM8 8h.01',
  check: 'm5 12 4 4L19 6', copy: 'M8 8h12v13H8zM4 16V3h11',
  panel: 'M3 4h18v16H3zM3 14h18', columns: 'M3 4h18v16H3zM12 4v16',
  lines: 'M4 5h16M4 10h12M4 15h16M4 20h10',
  layers: 'm2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5'
}

export function el(tag, cls = '', text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  return node
}

export function icon(name) {
  const node = svg('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': true })
  node.append(svg('path', { d: icons[name] }))
  return node
}

function buildFileIcons() {
  const glyphs = new Map()
  const line = (stroke, d, width = 1.3) => ({ stroke, 'stroke-width': width, d })
  function add(names, ...paths) {
    for (const name of names.split(' ')) glyphs.set(name, paths)
  }

  add('.java',
    line('#efa16c', 'M6 5C3.5 2.8 8 2.8 7 1M9 5c-1.5-1.2.8-1.8.8-2.7', 1.1),
    line('#82b9ec', 'M2.5 7h9v1.5a3.5 3.5 0 0 1-3.5 3.5H6a3.5 3.5 0 0 1-3.5-3.5ZM11.5 7H13a1.7 1.7 0 0 1 0 3.4h-2M1.5 14.5h11', 1.2))
  add('pom.xml .pom', line('#ee8792', 'M2 12.5 4 4l2.5 6 5.5-6-2 8.5', 1.5), line('#efad77', 'M12 4l2.5-1.8'))
  add('.kt .kts', line('#b396ed', 'M3 2v12M13 2 3 12M7 8l6 6', 1.5), line('#ed95b8', 'M3 6 7 2'))
  add('.gradle .gradle.kts gradlew gradlew.bat',
    line('#7bcbbd', 'M1.5 12.5V9a5.5 5.5 0 0 1 8-4.9l2 1Q14 6 13 3l1.5-.5Q16 8 11.5 8v4.5H9v-2H5v2Z M5 6q-1 3 2 2M9.5 6.5h.1', 1.15))
  add('.xml .xsd .xsl .xslt .wsdl', line('#eda976', 'm4.5 4-3.5 4 3.5 4m7-8 3.5 4-3.5 4M9.5 2 6.5 14'))
  add('.properties .ini .conf .cfg .toml .env .editorconfig .npmrc',
    line('#aab8ca', 'M2 3.5h2m3 0h7M2 8h7m3 0h2M2 12.5h3m3 0h6', 1.1),
    line('#8bbff9', 'M4 3.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M9 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M5 12.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0', 1.1))
  add('.yml .yaml', line('#c39ee9', 'M2 3l4 5 4-5M6 8v5M10 9h4m-4 4h4'))
  add('.json .jsonc .json5 .jsonl .ipynb', line('#e4c375', 'M6 2C2 2 6 8 1.5 8 6 8 2 14 6 14M10 2c4 0 0 6 4.5 6C10 8 14 14 10 14'))
  add('.sql .db .sqlite .sqlite3', line('#87bfe4', 'M2.5 4a5.5 2.3 0 1 0 11 0 5.5 2.3 0 1 0-11 0M2.5 4v8a5.5 2.3 0 0 0 11 0V4M2.5 8a5.5 2.3 0 0 0 11 0', 1.2))

  const s = 'M14 4.5C11 2 7 5.5 11.5 8s.5 6-2.5 3.5'
  add('.js .mjs .cjs', line('#e6ca72', 'M6 4v6a2.4 2.4 0 0 1-4.6 1' + s, 1.45))
  add('.ts .mts .cts', line('#79b6f5', 'M1 4h6M4 4v8.5' + s, 1.45))
  add('.jsx .tsx', line('#70c9e4', 'M1 8a7 2.8 0 1 0 14 0 7 2.8 0 1 0-14 0M4.5 2a7 2.8 60 1 0 7 12 7 2.8 60 1 0-7-12M11.5 2a7 2.8 120 1 0-7 12 7 2.8 120 1 0 7-12M7.5 8a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0', 1))
  add('.vue', line('#69c59b', 'M1.5 3 8 14 14.5 3', 1.5), line('#94abc2', 'M5 3l3 5 3-5'))
  const shield = 'M2 1.5h12l-1.2 11.4L8 14.5l-4.8-1.6Z'
  add('.html .htm .jsp .ftl .ejs', line('#ea906b', shield + 'M10.5 4.5h-5l.3 3h4.4l-.3 3L8 11l-2-.5', 1.2))
  add('.css .less .scss .sass', line('#7daef3', shield + 'M5.5 4.5h5l-.6 6L8 11l-2-.5M6 7.5h4.2', 1.2))
  add('package.json', line('#e08a8b', 'M8 1 14 4.5v7L8 15l-6-3.5v-7ZM2 4.5 8 8l6-3.5M8 8v7', 1.2))
  add('.lock package-lock.json pnpm-lock.yaml npm-shrinkwrap.json', line('#d8b379', 'M5 7V5a3 3 0 0 1 6 0v2M3 7h10v7H3ZM8 9.5v2'))

  add('.py .pyi .pyw', line('#7bb4e8', 'M4.5 5V3.5q0-2 3.5-2t3.5 2V6q0 2-2 2H8M8 5H3.5q-2 0-2 3t2 3M7 3.3h.1', 1.15),
    line('#ebcb74', 'M11.5 11v1.5q0 2-3.5 2t-3.5-2V10q0-2 2-2H8m0 3h4.5q2 0 2-3t-2-3M9 12.7h.1', 1.15))
  add('.go go.mod go.sum', line('#70c7db', 'M7 5.5C1 0 0 16 7 11V8.5H5M14.6 8a2.7 3.7 0 1 1-5.4 0 2.7 3.7 0 1 1 5.4 0', 1.4))
  add('.c .h', line('#80bbf8', 'M12 4a5.5 5.5 0 1 0 0 8', 1.5))
  add('.cpp .cc .cxx .hpp .hh .hxx', line('#82aaff', 'M9 3a5.2 5.2 0 1 0 0 10', 1.4), line('#b0c9ee', 'M7 8h3m-1.5-1.5v3M12 8h3m-1.5-1.5v3', 1.1))
  add('.cs .csproj', line('#c898f5', 'M9 3a5.2 5.2 0 1 0 0 10', 1.4), line('#d9baf5', 'M10 5 9 11M14 5l-1 6M8 7h7m-7 2h7', 1))
  add('.rs', line('#e8aa87', 'M1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 1 0-13 0M6 11V5h3a1.7 1.7 0 0 1 0 3.4H6m2.5 0L11 11', 1.2))
  add('.rb gemfile', line('#e4858c', 'M1.5 6 5 2.5h6L14.5 6 8 14ZM1.5 6h13M5.5 6 8 14l2.5-8', 1.15))
  add('.sh .bash .zsh .fish .ps1 .cmd .bat .command .bashrc .zshrc', line('#84cba7', 'm2 4 4 4-4 4m6 0h6', 1.4))
  add('.gitignore .gitattributes .gitmodules .gitconfig', line('#ed9176', 'M8 1l7 7-7 7-7-7ZM5 4l5.5 5.5M8 7v4', 1.2))
  add('dockerfile .dockerfile .dockerignore compose.yaml compose.yml docker-compose.yml docker-compose.yaml',
    line('#77b8eb', 'M1 8h10q2 0 2-3l2 2q-2.5 8-10 6Q2 12 1 8ZM2.5 8V5h9v3m-6 0V2h3v6', 1.1))

  add('.md .mdx .markdown readme', line('#85baff', 'M2 12V4l3 4 3-4v8M12.5 4v8M10 9.5l2.5 2.5L15 9.5'))
  add('.txt .text .log .rst license', line('#acb9ca', 'M2.5 3.5h11m-11 3h8m-8 3h11m-11 3h6', 1.15))
  add('.png .jpg .jpeg .gif .webp .ico .bmp .svg .svgz .avif .tif .tiff',
    line('#bd98e9', 'M1.5 2.5h13v11h-13ZM2 12l3.5-3.5 2 2 3.5-4 3.5 4M4 6a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 1.15))
  add('.csv .tsv .xls .xlsx', line('#80c3a2', 'M2 2.5h12v11H2ZM2 6h12M2 10h12M6 6v7.5', 1.15))
  add('.zip .tar .gz .tgz .7z .rar .jar .war', line('#dcb776', 'M3 1.5h10v13H3ZM6.5 4H8m0 2h1.5m-3 2H8M6.5 10h3v2h-3Z', 1.15))
  return glyphs
}

const fileIcons = buildFileIcons()

export const displayPath = path => path.replaceAll('\n', '↵').replaceAll('\t', '⇥')

export function absolutePath(root, path) {
  const sep = root.startsWith('/') ? '/' : '\\'
  const base = root.endsWith(sep) ? root : root + sep
  return base + (sep === '/' ? path : path.replaceAll('/', sep))
}

export function fileCaption(file, byDirectory, byModule = false, label = '') {
  const { path } = file
  const slash = path.lastIndexOf('/')
  const name = path.slice(slash + 1) || path
  const caption = el('span', 'truncate')
  if (byDirectory || byModule) {
    caption.textContent = displayPath(label || (byDirectory ? name : path))
  } else {
    caption.textContent = displayPath(name)
    if (name !== path) caption.append(' ', el('span', 'directory', displayPath(path.slice(0, slash))))
    if (file.renamedFrom) caption.append(' ← ' + displayPath(file.renamedFrom))
    if (file.renamedTo) caption.append(' → ' + displayPath(file.renamedTo))
  }
  const dot = name.lastIndexOf('.')
  if (!label && dot > 0 && name.length - dot <= 12 && (byDirectory || !byModule)) {
    caption.classList.add('filename')
    caption.firstChild.replaceWith(el('span', 'stem', displayPath(name.slice(0, dot))), el('span', 'extension', displayPath(name.slice(dot))))
  }
  return caption
}

export function fileGroups(files, prefix, byDirectory, byModule, project) {
  const modules = byModule && files.some(f => f.module)
  if (!modules && !byDirectory) return { groups: [], leaves: files }
  const children = new Map()
  const leaves = []
  for (const file of files) {
    const rest = file.path.slice(prefix.length)
    if (!modules && (!rest.includes('/') || rest.endsWith('/'))) leaves.push(file)
    else {
      const dir = modules ? file.module : rest.split('/')[0]
      if (!children.has(dir)) children.set(dir, [])
      children.get(dir).push(file)
    }
  }
  const groups = []
  for (const [dir, items] of children) {
    if (modules) {
      const root = dir === '.'
      const label = root ? project : dir.split('/').at(-1) || t('其他文件')
      groups.push({ items, label, path: dir && !root ? dir + '/' : '', type: 'module' })
      continue
    }
    let path = prefix + dir + '/'
    while (true) {
      const next = items[0].path.slice(path.length).split('/')[0] + '/'
      if (!items.every(f => f.path.startsWith(path + next) && f.path.length > path.length + next.length)) break
      path += next
    }
    groups.push({ items, label: path.slice(prefix.length, -1), path, type: 'folder' })
  }
  return { groups, leaves }
}

function groupModules(files, roots) {
  const modules = new Set(roots)
  return files.map(file => {
    let dir = file.path
    while (dir.includes('/')) {
      dir = dir.slice(0, dir.lastIndexOf('/'))
      if (modules.has(dir)) return { ...file, module: dir }
    }
    return { ...file, module: modules.has('.') ? '.' : '' }
  })
}

export function bindListKeys(list, selector, select = node => node.click()) {
  list.onkeydown = event => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const row = event.target.closest(selector)
    if (!row) return
    event.preventDefault()
    const rows = [...list.querySelectorAll(selector)].filter(node => !node.closest('details:not([open])'))
    const next = rows[rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    next.focus()
    select(next)
  }
}

export function createReviewTree(tree, fold, bindFile) {
  fold.onclick = () => {
    const open = !tree.querySelector(':scope > details[open]')
    for (const group of tree.querySelectorAll('details')) group.open = open
    updateFold()
  }
  function updateFold() {
    const collapse = !!tree.querySelector(':scope > details[open]')
    const tip = collapse ? t('折叠全部目录') : t('展开全部目录')
    fold.disabled = !tree.querySelector('details')
    if (fold.dataset.tip === tip) return
    setTip(fold, tip)
    fold.replaceChildren(icon(collapse ? 'collapse' : 'expand'))
  }
  tree.addEventListener('toggle', event => {
    if (event.target.parentElement === tree) updateFold()
  }, true)

  return (files, mode, project, roots) => {
    const byDirectory = mode !== 'flat'
    const modules = mode === 'module'
    function appendFiles(parent, files, prefix, byModule) {
      const { groups, leaves } = fileGroups(files, prefix, byDirectory, byModule, project)
      for (const { items, label, path, type } of groups) {
        const group = el('details', type)
        group.open = true
        const summary = el('summary')
        summary.title = path || label
        summary.append(icon('right'), icon(type === 'module' ? 'layers' : 'folder'),
          el('span', 'truncate', displayPath(label)), el('small', '', t('{0} 个文件', items.length)))
        if (type === 'module' && path) summary.append(el('small', 'truncate', displayPath(path.slice(0, -1))))
        group.append(summary)
        appendFiles(group, items, path, false)
        parent.append(group)
      }
      for (const file of leaves) {
        const row = el('div', 'file-row')
        const node = button(file.path)
        node.append(fileIcon(file.path), fileCaption(file, byDirectory), fileBadge(file))
        bindFile(node, file, row)
        row.append(node)
        parent.append(row)
      }
    }
    tree.replaceChildren()
    tree.scrollTop = 0
    appendFiles(tree, modules ? groupModules(files, roots) : files, '', modules)
    updateFold()
  }
}

export function fileIcon(path) {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  let paths = fileIcons.get(name)
  if (name.startsWith('.env.')) paths = fileIcons.get('.env')
  else if (name.startsWith('dockerfile.')) paths = fileIcons.get('dockerfile')
  else if (name.endsWith('.gradle.kts')) paths = fileIcons.get('.gradle.kts')
  else if (!paths && dot > 0) paths = fileIcons.get(name.slice(dot))
  if (!paths) return icon('file')
  const node = svg('svg', { class: 'icon', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true })
  for (const attrs of paths) node.append(svg('path', attrs))
  return node
}

export function setTip(node, text) {
  node.dataset.tip = text
  node.setAttribute('aria-label', text)
}

export function toolButton(title, glyph, fn) {
  const node = el('button')
  setTip(node, title)
  node.append(icon(glyph))
  node.onclick = fn
  return node
}

export function installTips() {
  const tip = document.getElementById('tooltip')
  let owner, timer
  function hide() {
    clearTimeout(timer)
    tip.hidden = true
    owner = null
  }
  function show(event) {
    const node = event.target.closest('[data-tip]')
    if (!node || node === owner) return
    hide()
    owner = node
    timer = setTimeout(() => {
      if (!node.isConnected || node.closest('[hidden], [inert], [aria-expanded=true]')) return hide()
      const anchor = node.getBoundingClientRect()
      const pad = 7
      // A modal dialog sits above every element outside its top layer.
      ;(node.closest('dialog') || document.body).append(tip)
      tip.textContent = node.dataset.tip
      tip.hidden = false
      const { width, height } = tip.getBoundingClientRect()
      const x = anchor.left + (anchor.width - width) / 2
      const y = anchor.bottom + pad + height <= window.innerHeight - pad
        ? anchor.bottom + pad : anchor.top - height - pad
      tip.style.left = Math.max(pad, Math.min(x, window.innerWidth - width - pad)) + 'px'
      tip.style.top = Math.max(pad, y) + 'px'
    }, event.type === 'focusin' ? 0 : 250)
  }
  function leave(event) {
    if (owner?.contains(event.target) && !owner.contains(event.relatedTarget)) hide()
  }
  document.addEventListener('pointerover', show)
  document.addEventListener('focusin', show)
  document.addEventListener('pointerout', leave)
  document.addEventListener('focusout', leave)
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide() })
  for (const event of ['pointerdown', 'click', 'scroll', 'change', 'close']) document.addEventListener(event, hide, true)
  window.addEventListener('blur', hide)
  window.addEventListener('resize', hide)
}

export function button(title, glyph, fn, text) {
  const node = el('button')
  node.title = title
  node.setAttribute('aria-label', title)
  if (glyph) node.append(icon(glyph))
  if (text) node.append(text)
  node.onclick = fn
  return node
}

export function createMenu(menu) {
  let anchor, shortcut
  function close(restore = false) {
    if (menu.hidden) return
    menu.hidden = true
    menu.replaceChildren()
    anchor.setAttribute('aria-expanded', 'false')
    if (restore) anchor.focus({ preventScroll: true })
    anchor = shortcut = null
  }
  function item(action, title, glyph, fn, enabled = true) {
    const entry = button(title, glyph, () => {
      close(true)
      fn()
    }, title)
    entry.dataset.action = action
    entry.setAttribute('role', 'menuitem')
    entry.disabled = !enabled
    entry.tabIndex = -1
    entry.removeAttribute('title')
    menu.append(entry)
    return entry
  }
  function open(node, event, onKey) {
    shortcut = onKey
    anchor = node
    anchor.setAttribute('aria-expanded', 'true')
    menu.hidden = false
    menu.scrollTop = 0
    const rect = anchor.getBoundingClientRect()
    const { width, height } = menu.getBoundingClientRect()
    const x = event.clientX || rect.left
    const y = event.clientY || rect.bottom
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - width - 6)) + 'px'
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - height - 6)) + 'px'
    menu.querySelector('button:enabled').focus({ preventScroll: true })
  }
  menu.onkeydown = event => {
    if (shortcut?.(event)) return event.preventDefault()
    const items = [...menu.querySelectorAll('button:enabled')]
    const current = items.indexOf(document.activeElement)
    const positions = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }
    if (event.key === 'Escape') close(true)
    else if (Object.hasOwn(positions, event.key)) items[(positions[event.key] + items.length) % items.length].focus()
    else return
    event.preventDefault()
  }
  function dismiss(event) {
    if (!menu.hidden && !menu.contains(event.target)) close()
  }
  for (const type of ['pointerdown', 'click', 'focusin', 'scroll']) document.addEventListener(type, dismiss, true)
  window.addEventListener('blur', () => close())
  window.addEventListener('resize', () => close())
  return { open, close, item }
}

export function empty(container, title, sub, glyph = 'file') {
  const box = el('div', 'empty')
  box.append(icon(glyph), el('strong', '', title))
  if (sub) box.append(el('span', '', sub))
  container.replaceChildren(box)
}

const fileBadges = {
  U: ['untracked', '未跟踪'],
  A: ['new', '新增'],
  M: ['mod', '修改'],
  D: ['del', '删除'],
  R: ['renamed', '重命名'],
  '!': ['conflict', '合并冲突']
}

export function fileStatusCode(status) {
  if (status === '??') return 'U'
  if (status.includes('U') || status === 'AA' || status === 'DD') return '!'
  return status.replaceAll('.', '').at(-1)
}

export function fileBadge(file) {
  const code = fileStatusCode(file.status)
  const [kind, title] = fileBadges[code] || ['other', file.status]
  const badge = el('b', 'badge ' + kind, code)
  badge.title = t(file.reason || title)
  return badge
}

export function parsePatch(patch) {
  let left = 0, right = 0, plus = 0, minus = 0, started = false
  const lines = [], changes = []
  let change
  const raw = patch.split('\n')
  if (raw.at(-1) === '') raw.pop()
  for (const [row, text] of raw.entries()) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text)
    if (hunk) {
      started = true
      change = null
      left = Number(hunk[1])
      right = Number(hunk[2])
      lines.push({ type: 'hunk', text })
    } else if (!started || text.startsWith('\\')) {
      if (!/^(diff --git |index |--- |\+\+\+ )/.test(text)) lines.push({ type: 'info', text })
    } else if (text.startsWith('+') || text.startsWith('-')) {
      // Git can put several independent edits inside a single @@ hunk.
      if (!change) {
        change = []
        changes.push(change)
      }
      const add = text.startsWith('+')
      const line = add ? { type: 'add', text: text.slice(1), right: right++, row }
        : { type: 'remove', text: text.slice(1), left: left++, row }
      if (add) plus++
      else minus++
      lines.push(line)
      change.push(line)
    } else {
      change = null
      lines.push({ type: 'context', text: text.slice(1), left: left++, right: right++ })
    }
  }
  return { lines, plus, minus, changes }
}

export function bindChangeChecks(content, sources, changes, bar, onChange) {
  const count = el('span', 'change-count')
  bar.lastChild.before(count)
  content.classList.add('with-checks')
  const checks = changes.map((group, i) => {
    const anchor = group.find(line => line.type === 'add') || group[0]
    const label = el('label', 'change-check')
    const input = el('input', 'pick-change')
    input.type = 'checkbox'
    setTip(input, t('提交第 {0} 处改动', i + 1))
    input.onchange = () => onChange(changes.filter((_, j) => checks[j].checked))
    label.append(input)
    sources.get(anchor)[0].before(label)
    return input
  })
  function update(file) {
    const rows = file?.partial && new Set(file.partial.rows)
    let n = 0
    changes.forEach((group, i) => {
      const checked = rows ? rows.has(group[0].row) : !!file
      checks[i].checked = checked
      if (checked) n++
      for (const line of group) sources.get(line)?.[0].parentElement.classList.toggle('included', checked)
    })
    count.textContent = t('已选 {0} / {1} 处', n, changes.length)
  }
  return { checks, update }
}

export function paired(lines) {
  const rows = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]
    if (line.type === 'add' || line.type === 'remove') {
      const removed = [], added = []
      while (lines[i]?.type === 'remove') removed.push(lines[i++])
      while (lines[i]?.type === 'add') added.push(lines[i++])
      for (let j = 0; j < Math.max(removed.length, added.length); j++) rows.push([removed[j], added[j]])
    } else {
      rows.push([line, line])
      i++
    }
  }
  return rows
}

function emphasizePair(left, right) {
  const words = node => node.textContent.match(/[\p{L}\p{N}_]+|\s+|./gu) || []
  const a = words(left), b = words(right)
  // Prefer word-sized edits. Uneven token counts use a single common prefix/suffix.
  if (a.length !== b.length || a.length > 200) {
    a.splice(0, a.length, left.textContent)
    b.splice(0, b.length, right.textContent)
  }
  const parts = [[], []]
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) {
      for (const side of parts) side.push(a[i])
      continue
    }
    const before = [...a[i]], after = [...b[i]]
    let head = 0, tail = 0
    const length = Math.min(before.length, after.length)
    while (head < length && before[head] === after[head]) head++
    while (tail < length - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++
    for (const [j, chars] of [before, after].entries()) {
      const middle = chars.slice(head, chars.length - tail).join('')
      if (head) parts[j].push(chars.slice(0, head).join(''))
      if (middle) parts[j].push(el('span', 'inline-change', middle))
      if (tail) parts[j].push(chars.slice(-tail).join(''))
    }
  }
  left.replaceChildren(...parts[0])
  right.replaceChildren(...parts[1])
}

export function syncColumns(columns, enabled) {
  const synced = []
  for (const [i, column] of columns.entries()) {
    const other = columns[1 - i]
    column.onscroll = () => {
      const expected = synced[i]
      synced[i] = undefined
      if (column.scrollLeft === expected || !enabled()) return
      const target = Math.min(column.scrollLeft, other.scrollWidth - other.clientWidth)
      if (other.scrollLeft === target) return
      other.scrollLeft = target
      synced[1 - i] = other.scrollLeft
    }
  }
}

export function codeView(lines, split, hunkAction) {
  const content = el('div', 'code scroll grow' + (split ? ' split' : ''))
  const pairs = paired(lines)
  const hunks = []
  function addHunk(row, line) {
    hunks.push(row)
    if (hunkAction) row.prepend(hunkAction(line.text))
  }
  const number = n => el('span', 'num', n ?? '')
  // Map insertion order follows the screen, with both copies of a context line sharing one entry.
  const sources = new Map()
  function source(line) {
    const span = el('span', 'source', line?.text || '')
    if (line?.left != null || line?.right != null) {
      if (!sources.has(line)) sources.set(line, [])
      sources.get(line).push(span)
    }
    return span
  }
  if (!split) {
    const block = el('div', 'unified')
    for (const line of lines) {
      const row = el('div', 'line ' + line.type)
      row.append(number(line.left), number(line.right), source(line))
      if (line.type === 'hunk') addHunk(row, line)
      block.append(row)
    }
    content.append(block)
  } else {
    const columns = [el('div', 'column'), el('div', 'column')]
    for (const [index, pair] of pairs.entries()) {
      pair.forEach((line, i) => {
        const row = el('div', 'line ' + (line?.type || 'gap'))
        row.style.gridRow = index + 1
        row.append(number(i ? line?.right : line?.left), source(line))
        if (!i && line?.type === 'hunk') addHunk(row, line)
        columns[i].append(row)
      })
    }
    syncColumns(columns, () => content.classList.contains('sync') && !content.classList.contains('wrap'))
    content.append(...columns)
  }
  for (const [left, right] of pairs) {
    if (left?.type === 'remove' && right?.type === 'add' && left.text.length + right.text.length <= 4096) {
      const before = sources.get(left)[0], after = sources.get(right)[0]
      emphasizePair(before, after)
      // Keep both Git rows for selection, but index only the visible row for search.
      if (!split && right.row === left.row + 1 && left.text.length > 2 &&
          !before.childElementCount && after.childElementCount) {
        before.parentElement.remove()
        sources.delete(left)
        const row = after.parentElement
        row.classList.replace('add', 'inline-edit')
        row.firstChild.textContent = left.left
      }
    }
  }
  return { content, sources, hunks }
}

function diffPattern(query, sensitive, whole, regex) {
  let pattern = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (whole) {
    const word = /[\p{L}\p{M}\p{N}_$]/u.source
    pattern = '(?<!' + word + ')(?:' + pattern + ')(?!' + word + ')'
  }
  return new RegExp(pattern, sensitive ? 'gu' : 'giu')
}

export function createDiffSearch() {
  const bar = el('div', 'diff-search')
  bar.hidden = true
  const mac = document.defaultView.navigator.platform.includes('Mac')
  const button = toolButton(t('在差异中查找') + (mac ? ' · ⌘ F' : ' · Ctrl F'), 'search', open)
  button.className = 'diff-find'
  button.setAttribute('aria-keyshortcuts', mac ? 'Meta+F' : 'Control+F')
  button.setAttribute('aria-expanded', 'false')
  const field = el('div', 'search')
  const input = el('input')
  input.type = 'search'
  input.placeholder = t('在差异中查找')
  input.setAttribute('aria-label', input.placeholder)
  input.spellcheck = false
  const count = el('output')
  field.append(input, count)
  const controls = el('div', 'row')
  const sensitive = option('Aa', t('区分大小写'))
  const whole = option('ab', t('全词匹配'))
  const regex = option('.*', t('正则表达式'))
  const previous = toolButton(t('上一处') + ' · Shift Enter', 'up', () => select(current - 1))
  const next = toolButton(t('下一处') + ' · Enter', 'down', () => select(current + 1))
  const close = toolButton(t('关闭') + ' · Esc', 'close', () => {
    bar.hidden = true
    button.setAttribute('aria-expanded', 'false')
    clear()
    button.focus({ preventScroll: true })
  })
  close.className = 'diff-find-close'
  controls.append(previous, next, close)
  bar.append(field, controls)
  let sources, current = -1
  const hits = []
  const marked = new Map()

  function option(text, title) {
    const node = el('button', '', text)
    setTip(node, title)
    node.setAttribute('aria-pressed', 'false')
    node.onclick = () => {
      node.setAttribute('aria-pressed', String(node.getAttribute('aria-pressed') !== 'true'))
      search()
      input.focus()
    }
    controls.append(node)
    return node
  }

  function open() {
    if (bar.hidden) {
      bar.hidden = false
      button.setAttribute('aria-expanded', 'true')
      search()
    }
    input.focus()
    input.select()
  }

  function clear() {
    for (const [node, children] of marked) node.replaceChildren(...children)
    marked.clear()
    hits.length = 0
    current = -1
    previous.disabled = next.disabled = true
    count.textContent = ''
    input.removeAttribute('aria-invalid')
  }

  function select(index) {
    if (!hits.length) return
    for (const mark of hits[current]?.marks || []) mark.classList.remove('current')
    current = (index + hits.length) % hits.length
    count.textContent = (current + 1) + '/' + hits.length
    for (const mark of hits[current].marks) {
      mark.classList.add('current')
      mark.scrollIntoView?.({ block: 'center', inline: 'nearest' })
    }
  }

  function search(keep) {
    clear()
    if (!input.value) return
    let pattern
    try {
      const enabled = node => node.getAttribute('aria-pressed') === 'true'
      pattern = diffPattern(input.value, enabled(sensitive), enabled(whole), enabled(regex))
    } catch {
      input.setAttribute('aria-invalid', 'true')
      count.textContent = t('正则表达式无效')
      return
    }
    let selected = 0
    for (const [line, nodes] of sources) {
      let end = 0
      for (const match of line.text.matchAll(pattern)) {
        if (!match[0]) continue
        const start = match.index
        const marks = nodes.map(node => {
          if (!end) {
            marked.set(node, [...node.childNodes])
            node.replaceChildren()
          }
          const mark = el('mark', '', match[0])
          if (start > end) node.append(line.text.slice(end, start))
          node.append(mark)
          return mark
        })
        if (line === keep?.line && start === keep.start) selected = hits.length
        hits.push({ line, start, marks })
        end = start + match[0].length
      }
      if (end && end < line.text.length) for (const node of nodes) node.append(line.text.slice(end))
    }
    if (!hits.length) {
      count.textContent = t('没有匹配项')
      return
    }
    previous.disabled = next.disabled = false
    select(selected)
  }

  input.oninput = () => search()
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    select(current + (event.shiftKey ? -1 : 1))
  }

  function attach(rows, focus = true) {
    sources = rows
    button.hidden = !sources.size
    if (!bar.hidden) {
      marked.clear()
      search(hits[current])
      if (focus) input.focus({ preventScroll: true })
    }
  }
  return { button, bar, attach }
}

// A lane tracks a pending parent, not a branch name. Joins remove duplicate lanes.
export function layout(rows) {
  let lanes = [], nextColor = 0, width = 1
  const lane = hash => ({ hash, color: nextColor++ % 8 })
  const graph = rows.map(({ hash, parents }) => {
    let at = lanes.findIndex(l => l.hash === hash)
    const start = at < 0
    if (start) at = lanes.push(lane(hash)) - 1
    const current = lanes[at]
    const after = lanes.slice()
    after.splice(at, 1)
    parents.forEach((parent, i) => {
      if (!after.some(l => l.hash === parent)) after.splice(at + i, 0, i ? lane(parent) : { ...current, hash: parent })
    })
    width = Math.max(width, lanes.length, after.length)
    const edges = []
    lanes.forEach((l, i) => {
      if (i !== at || !start) edges.push({ from: i, to: i, color: l.color, upper: true })
      if (i !== at) edges.push({ from: i, to: after.indexOf(l), color: l.color })
    })
    for (const parent of parents) {
      const to = after.findIndex(l => l.hash === parent)
      edges.push({ from: at, to, color: after[to].color })
    }
    lanes = after
    return { at, color: current.color, edges }
  })
  return { graph, width }
}

const colors = ['#78a8ff', '#e9ac68', '#ae91ff', '#54cda5', '#ed7c97', '#67d3e2', '#c4ca6c', '#e696d2']
export function graphSvg(row, width, head) {
  const x = lane => lane * 14 + 12
  const node = svg('svg', { width: width * 14 + 10, height: 38, 'aria-hidden': true })
  for (const { from, to, color, upper } of row.edges) {
    const d = upper ? 'M' + x(from) + ' 0V19' :
      'M' + x(from) + ' 19 C' + x(from) + ' 30 ' + x(to) + ' 27 ' + x(to) + ' 38'
    node.append(svg('path', { d, fill: 'none', stroke: colors[color], 'stroke-width': 1.8 }))
  }
  node.append(svg('circle', { cx: x(row.at), cy: 19, r: head ? 5 : 3.4, stroke: colors[row.color],
    'stroke-width': 2, fill: head ? '#161923' : colors[row.color] }))
  return node
}
