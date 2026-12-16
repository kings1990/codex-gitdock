import { el, icon, button, toolButton, setTip, createMenu } from './view.mjs'
import { t } from './i18n.mjs'

const starsByRoot = new Map()

function branchStars(root) {
  const key = 'git-desk.stars:' + root
  if (!starsByRoot.has(root)) {
    let saved
    try { saved = JSON.parse(window.localStorage.getItem(key)) } catch {}
    starsByRoot.set(root, new Set(Array.isArray(saved) ? saved : []))
  }
  const stars = starsByRoot.get(root)
  return {
    has: ref => stars.has(ref),
    toggle(ref) {
      if (!stars.delete(ref)) stars.add(ref)
      try { window.localStorage.setItem(key, JSON.stringify([...stars])) } catch {}
    }
  }
}

function upstreamName(r) {
  return r.upstream.replace(/^refs\/(heads|remotes)\//, '')
}

export function checkoutTarget(state, branch) {
  if (branch.type !== 'remotes') return branch
  const locals = state.refs.filter(r => r.type === 'heads' && r.upstream === branch.ref)
  return locals.length === 1 ? locals[0] : branch
}

export function createBranchMenu(menu, dialog, getState, run, locked) {
  const popup = createMenu(menu)
  dialog.addEventListener('close', () => {
    if (!dialog.open) popup.close()
  })

  function open(event, anchor, branch) {
    const state = getState()
    if (!state || !state.refs.includes(branch)) return
    popup.close()
    const local = branch.type === 'heads'
    const current = local && branch.name === state.branch
    const dest = checkoutTarget(state, branch)
    const active = !!state.branch && !!state.head
    const same = dest.type === 'heads' && dest.name === state.branch
    const remotes = state.remotes.filter(r => branch.name.startsWith(r.name + '/'))
    const target = remotes.length === 1 ? branch.name.slice(remotes[0].name.length + 1) : ''
    const occupied = local && !current && branch.checkedOut
    const readOnly = locked()
    const update = !occupied && branch.upstream && state.remotes.some(r => r.name === branch.remote)
    const ambiguous = !local && dest === branch && state.refs.some(r => r.type === 'heads' && r.upstream === branch.ref)
    const checkout = !same && !dest.checkedOut && (dest.type === 'heads' || (target && !state.refs.some(r => r.ref === 'refs/heads/' + target)))
    const name = branch.name
    const currentName = state.branch || 'HEAD'
    const rect = anchor.getBoundingClientRect()
    const position = event.type === 'contextmenu' ? event : { clientX: rect.right, clientY: rect.top }
    const parent = dialog.open ? dialog : document.body
    parent.append(menu)
    menu.setAttribute('aria-label', t('分支操作：{0}', name))

    function add(op, title, enabled = true, click) {
      const item = button(title, null, click || (() => {
        popup.close()
        run(op, branch, dest)
      }))
      item.setAttribute('role', 'menuitem')
      item.dataset.op = op
      item.disabled = !enabled || (readOnly && !['compare', 'compareWorktree'].includes(op))
      if (item.disabled && (occupied || dest.checkedOut && !same)) {
        item.title = t('该分支正在其他工作树使用。')
      }
      item.append(el('span', '', title))
      menu.append(item)
      return item
    }
    const divider = () => menu.append(el('hr'))
    function tracking() {
      menu.replaceChildren()
      add('back', t('返回分支操作'), true, main).prepend(icon('left'))
      divider()
      add('trackBranch', t('修改跟踪关系'), state.refs.some(r => r.type === 'remotes'))
      add('untrackBranch', t('取消跟踪'), !!branch.upstream)
      popup.open(anchor, position, keyboard)
    }
    function main() {
      menu.replaceChildren()
      if (!current) {
        const rename = !checkout && dest.type === 'remotes' && !!target
        add('switch', rename ? t('检出为新名称…') : t('检出'), checkout || rename)
      }
      add('create', t('基于「{0}」新建分支…', name))
      if (!current) {
        add('checkoutRebase', t('检出并变基到「{0}」', currentName), active && checkout && !ambiguous)
        if (local) add('checkoutUpdate', t('检出并更新'), update)
      }
      divider()
      if (!current) add('compare', t('与「{0}」比较', currentName), !!state.head)
      add('compareWorktree', t('与工作区比较差异'))
      divider()
      if (!current) {
        add('rebase', t('将「{0}」变基到「{1}」', currentName, name), active)
        add('merge', t('将「{0}」合并到「{1}」', name, currentName), active)
        divider()
      }
      add('worktree', t('基于「{0}」新建工作树…', name))
      divider()
      if (local) {
        add('update', t('更新'), update)
        add('push', t('推送…'), active && state.remotes.length)
        const tracked = add('tracking', branch.upstream ? t('跟踪分支「{0}」', upstreamName(branch)) :
          t('管理跟踪分支'), !occupied, tracking)
        tracked.setAttribute('aria-haspopup', 'menu')
        tracked.append(icon('right'))
        divider()
        const rename = add('renameBranch', t('重命名…'), !occupied)
        rename.append(el('small', '', 'F2'))
        if (!current) add('deleteBranch', t('删除分支'), active && !occupied)
      } else {
        add('pullRebase', t('使用变基拉取到「{0}」', currentName), active && target)
        add('pullMerge', t('使用合并拉取到「{0}」', currentName), active && target)
        divider()
        add('deleteRemote', t('删除分支'), target && !branch.isDefault && !['master', 'main'].includes(target))
      }
      popup.open(anchor, position, keyboard)
    }
    function keyboard(e) {
      if (e.key === 'ArrowRight' && e.target.dataset.op === 'tracking') tracking()
      else if ((e.key === 'ArrowLeft' || e.key === 'Escape') && menu.querySelector('[data-op=back]')) {
        main()
        menu.querySelector('[data-op=tracking]').focus()
      } else if (e.key === 'F2' && local && !occupied) {
        popup.close()
        run('renameBranch', branch, dest)
      } else return false
      return true
    }
    if (event.key === 'F2' && !occupied) return run('renameBranch', branch, dest)
    main()
  }
  return { open, close: popup.close }
}

export function renderRefTree(container, state, { query, expanded, active, select, context, picker = false }) {
  const filter = query.trim().toLowerCase()
  const current = 'refs/heads/' + state.branch
  const stars = picker && branchStars(state.root)
  const starButtons = new Map()
  const heads = new Map()
  const groups = { heads: [], remotes: [], tags: [] }
  for (const r of state.refs) {
    if (filter && !r.name.toLowerCase().includes(filter) && !upstreamName(r).toLowerCase().includes(filter)) continue
    groups[r.type].push(r)
    if (r.type === 'heads') heads.set(r.name, r)
  }

  function star(r) {
    const node = toolButton('', 'star', () => {
      stars.toggle(r.ref)
      for (const update of starButtons.get(r.ref)) update()
    })
    node.className = 'ref-star'
    node.prepend(icon(r.ref === current ? 'check' : 'branch'))
    function update() {
      const on = stars.has(r.ref)
      node.setAttribute('aria-pressed', String(on))
      setTip(node, on ? t('取消收藏 {0}', r.name) : t('收藏 {0}', r.name))
    }
    if (!starButtons.has(r.ref)) starButtons.set(r.ref, [])
    starButtons.get(r.ref).push(update)
    update()
    return node
  }

  function leaf(parent, r, label) {
    const row = el('div', 'ref-row')
    const tag = r.type === 'tags'
    const upstream = upstreamName(r)
    if (picker && !tag) row.append(star(r))
    const item = button(r.name, tag ? 'tag' : picker ? null : 'branch', () => {
      if (picker) {
        container.querySelector('.active')?.classList.remove('active')
        item.classList.add('active')
      }
      select(r)
    })
    item.dataset.ref = r.ref
    item.classList.toggle('active', active === r.ref)
    item.append(el('span', 'truncate', label))
    if (r.ref === current) item.append(el('small', 'ref-current', t('当前')))
    if (upstream) {
      item.title += ' · ' + upstream
      if (picker) item.append(el('small', 'truncate ref-upstream', upstream))
    }
    row.append(item)
    if (!tag && context) {
      const show = event => {
        event.preventDefault()
        if (picker) item.click()
        context(event, item, r)
      }
      row.oncontextmenu = show
      item.setAttribute('aria-haspopup', 'menu')
      item.onkeydown = event => {
        if (event.key === 'ArrowRight' || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10') ||
            (event.key === 'F2' && r.type === 'heads')) show(event)
      }
      if (picker) {
        const more = button(t('分支操作：{0}', r.name), 'right', show)
        more.className = 'ref-more'
        more.setAttribute('aria-haspopup', 'menu')
        row.append(more)
      }
    } else if (picker) item.append(icon('right'))
    parent.append(row)
  }

  function group(parent, type, label, refs, prefix, initiallyOpen) {
    const key = type + '/' + prefix
    const box = el('details', prefix ? 'folder' : 'ref-group')
    if (!prefix) box.dataset.group = type
    const title = el('summary')
    title.append(icon('right'))
    if (prefix) title.append(icon('folder'))
    title.append(el('span', 'truncate', label), el('small', '', refs.length))
    box.append(title)
    parent.append(box)

    // Materialize one level at a time, even for remotes with thousands of refs.
    function populate() {
      if (box.childElementCount > 1) return
      const folders = new Map()
      const leaves = []
      for (const r of refs) {
        const slash = r.name.indexOf('/', prefix.length)
        if (slash === -1) leaves.push(r)
        else {
          const dir = r.name.slice(prefix.length, slash)
          if (!folders.has(dir)) folders.set(dir, [])
          folders.get(dir).push(r)
        }
      }
      for (const [dir, children] of folders) {
        const path = prefix + dir + '/'
        const reveal = children.some(r => r.ref === active || r.ref === current)
        group(box, type, dir, children, path, reveal || type === 'recent')
      }
      if (picker) leaves.sort((a, b) => Number(stars.has(b.ref)) - Number(stars.has(a.ref)))
      for (const r of leaves) leaf(box, r, r.name.slice(prefix.length))
      if (!refs.length) box.append(el('small', 'ref-empty', t('暂无分支或标签')))
    }
    box.open = !!filter || (expanded.get(key) ?? initiallyOpen)
    if (box.open) populate()
    box.ontoggle = () => {
      if (!box.isConnected) return
      if (!filter) expanded.set(key, box.open)
      if (box.open) populate()
    }
  }

  const recent = picker && !filter ? state.recent.map(name => heads.get(name)).filter(Boolean) : []
  if (recent.length) group(container, 'recent', t('最近使用'), recent, '', true)
  for (const [type, label] of [['heads', t('本地分支')], ['remotes', t('远端分支')], ['tags', t('标签')]]) {
    const refs = groups[type]
    if (!refs.length && (filter || !picker)) continue
    group(container, type, label, refs, '', !picker || (type === 'heads' && !recent.length && !!refs.length))
  }
  if (filter && !Object.values(groups).some(refs => refs.length)) container.append(el('p', 'hint', t('没有匹配项')))
}
