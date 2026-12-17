import { t, time, localMessage } from './i18n.mjs'
import { el, toolButton, empty } from './view.mjs'

export function createOrganizer({ api, perform, modal, getState, visibleSelection, hiddenCount, setWriteAccess }) {
  const $ = id => document.getElementById(id)
  const label = path => path.replaceAll('\n', '↵').replaceAll('\t', '⇥')
  const descriptors = files => files.map(({ path, stamp }) => ({ path, stamp }))
  let generation = 0, selectedId

  function scope(box, paths) {
    const s = getState()
    const list = el('div', 'scope scroll')
    list.append(...paths.map(p => el('div', '', label(p))))
    box.append(el('p', 'hint', s.root + ' · ' + (s.branch || s.head.slice(0, 8)) + ' · ' + t('{0} 个文件', paths.length)), list)
  }

  function input(id, placeholder, value = '') {
    const field = el('input', 'field')
    field.id = id
    field.placeholder = placeholder
    field.setAttribute('aria-label', placeholder)
    field.value = value
    field.maxLength = 80
    return field
  }

  function changeList(data) {
    return perform('list', data, '更新变更列表…')
  }

  function edit(name) {
    const field = input('listName', t('变更列表名称'), name)
    const box = modal(name ? t('编辑变更列表') : t('新建变更列表'), name ? t('重命名') : t('创建'), () => {
      const value = field.value.trim()
      changeList(name ? { action: 'rename', name, target: value } : { action: 'create', name: value })
    })
    box.append(field, el('p', 'hint', t('仅保存在当前工作树，按路径分组，不会移动磁盘文件。')))
    field.oninput = () => { $('ok').disabled = !field.value.trim() || field.value.trim() === name }
    field.oninput()
    if (name) {
      const remove = toolButton(t('删除列表'), 'trash', () => {
        $('dialog').close()
        const confirm = modal(t('删除变更列表'), t('删除列表'), () => changeList({ action: 'remove', name }), 'danger')
        confirm.append(el('p', '', t('删除「{0}」后，文件将回到默认分组。不会删除文件或更改暂存区。', name)))
      })
      remove.className = 'danger'
      box.append(remove)
    }
    field.focus()
  }

  function selectionScope(box, files) {
    scope(box, files.map(f => f.path))
    const hidden = hiddenCount()
    if (hidden) box.append(el('p', 'caution', t('筛选隐藏 {0}', hidden) + ' · ' + t('不参与本次操作')))
  }

  function move(files) {
    if (!files.length || getState().blocked) return
    const select = el('select', 'field')
    select.id = 'listTarget'
    select.setAttribute('aria-label', t('目标变更列表'))
    select.add(new Option(t('默认分组（已跟踪 / 未跟踪）'), ''))
    for (const name of getState().lists) select.add(new Option(name, name))
    const create = new Option('＋ ' + t('新建变更列表') + '…', '')
    select.add(create)
    const field = input('listName', t('新列表名称'))
    const box = modal(t('移动到变更列表'), t('移动'), () => {
      const data = { files: descriptors(files) }
      if (create.selected) changeList({ ...data, action: 'create', name: field.value.trim() })
      else changeList({ ...data, action: 'move', name: select.value })
    })
    selectionScope(box, files)
    box.append(select, field)
    select.selectedIndex = files.every(f => !f.list) ? 1 : 0
    select.onchange = field.oninput = () => {
      field.hidden = !create.selected
      $('ok').disabled = create.selected ? !field.value.trim() : files.every(f => f.list === select.value)
    }
    select.onchange()
    if (create.selected) field.focus()
  }

  function changeFiles(op, files, batch) {
    const remove = op === 'deleteFiles'
    const [title, progress, hint] = {
      addToVcs: ['添加到版本控制', '正在添加到版本控制…', '仅暂存以下新增文件，不会提交。'],
      unstage: ['取消暂存', '正在取消暂存…', '仅取消以下文件的暂存，保留磁盘内容。'],
      deleteFiles: ['删除文件', '正在移入废纸篓…', '文件将移入系统废纸篓。已跟踪文件会显示为待提交的删除，不会自动暂存或提交。']
    }[op]
    const apply = () => perform(op, { files: descriptors(files), confirmed: remove }, progress)
    if (!remove && !batch) return apply()
    const box = modal(t(title), remove ? t('移入废纸篓') : t(title), apply, remove ? 'danger' : 'primary')
    scope(box, files.map(f => f.path))
    box.append(el('p', remove ? 'caution' : 'hint', t(hint)))
  }

  const actions = {
    shelve: ['搁置所选变更', '确认搁置', '正在搁置…', '选中内容将保存到本工作树的 Shelf，并从工作区和暂存区移除。恢复时作为未暂存变更。'],
    stash: ['储藏所选变更', '确认储藏', '正在储藏…', '选中内容将保存到 Git Stash，并从工作区和暂存区移除。所有关联工作树可见。'],
    rollback: ['回滚所选变更', '确认回滚', '正在回滚…']
  }

  function park(op, files = visibleSelection()) {
    if (!files.length) return
    const s = getState()
    const [heading, confirm, progress, hint] = actions[op]
    const rollback = op === 'rollback'
    const paths = new Set(files.map(f => f.path))
    const field = rollback ? null : input('saveMessage', t('可选说明'), $('message').value.split('\n')[0].slice(0, 120))
    const box = modal(t(heading), t(confirm), () => {
      const data = { files: descriptors(files) }
      if (rollback) data.confirmed = true
      else data.message = field.value.trim()
      perform(op, data, progress)
    }, rollback ? 'danger' : 'primary')
    selectionScope(box, files)
    if (field) {
      field.maxLength = 120
      box.append(field, el('p', 'caution', t(hint)))
    }
    let error = ''
    if (!s.head) error = t('请先完成首次提交。')
    else if (rollback && files.some(f => f.status === '??')) error = t('未跟踪文件不能回滚，请取消勾选或改用搁置。')
    else if (op === 'stash' && files.some(f => f.status === 'D.')) error = t('按路径储藏不支持暂存删除，请改用搁置。')
    else if (op === 'stash' && s.files.some(f => !paths.has(f.path) && f.status !== '??' && !f.status.startsWith('.'))) {
      error = t('另有未勾选的暂存项，Git 储藏会包含它们。请改用搁置。')
    }
    if (error) {
      box.append(el('p', 'danger', error))
      $('ok').disabled = true
    } else if (rollback) {
      const added = files.filter(f => f.status === 'A.' && !paths.has(f.renamedFrom))
      if (added.length) box.append(el('p', 'hint', t('新增文件将保留在本地，变为未跟踪文件。')))
      if (added.length < files.length) box.append(el('p', 'hint', t('此操作无法撤销。')))
    }
  }

  function confirmRestore(kind, item, paths) {
    const box = modal(kind === 'shelf' ? t('恢复搁置') : t('应用 Git 储藏'), t('确认恢复'), () =>
      perform('restore', { kind, id: item.id }, '正在恢复…'))
    box.append(el('strong', '', item.name))
    scope(box, paths)
    box.append(el('p', 'caution', kind === 'shelf'
      ? t('恢复为未暂存变更，不覆盖现有修改。保留搁置副本。')
      : t('应用到当前分支并尝试恢复暂存状态，保留储藏。若发生冲突，可在顶部处理。')))
  }

  async function showSaved(kind, keepSelection = false) {
    const seq = ++generation
    if (kind !== 'stash' && kind !== 'shelf') return
    if (!keepSelection) selectedId = null
    const shelf = kind === 'shelf'
    const list = $('savedList')
    const viewer = $('savedDiff')
    $('savedTitle').textContent = shelf ? t('搁置 · Shelf') : t('储藏 · Git Stash')
    $('savedHint').textContent = shelf ? t('仅当前工作树') : t('同仓库的工作树共享')
    empty(list, t('正在读取…'))
    viewer.replaceChildren()
    async function inspect(row, item) {
      selectedId = item.id
      const token = ++generation
      list.querySelector('.active')?.classList.remove('active')
      row.classList.add('active')
      empty(viewer, t('正在加载差异…'))
      try {
        const { paths, patch, truncated } = await api('preview', { kind, id: item.id })
        if (token !== generation) return
        const bar = el('div', 'diff-header')
        const title = el('strong', 'truncate grow', t('{0} 个文件', paths.length) + ' · ' + item.name)
        title.title = paths.map(label).join('\n')
        const restore = toolButton(shelf ? t('恢复搁置到当前工作区并保留副本') : t('应用 Git Stash 并保留储藏'), 'restore', () => confirmRestore(kind, item, paths))
        restore.id = 'restoreSaved'
        setWriteAccess(restore, paths.length > 0)
        bar.append(title, restore)
        if (shelf) {
          const remove = toolButton(t('删除搁置副本'), 'trash', () => {
            const box = modal(t('删除搁置副本'), t('永久删除'), () => perform('removeShelf', { id: item.id }, '删除副本…'), 'danger')
            box.append(el('p', 'danger', t('确定永久删除「{0}」？该副本无法撤销，工作区不会改变。', item.name)))
            scope(box, paths)
          })
          remove.className = 'danger'
          setWriteAccess(remove)
          bar.append(remove)
        }
        const body = el('div', 'scroll grow saved-patch')
        const lines = patch.split('\n', 3501)
        for (const line of lines.slice(0, 3500)) {
          const style = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : line.startsWith('@@') ? 'hunk' : ''
          body.append(el('div', style, line || ' '))
        }
        viewer.replaceChildren(bar, body)
        if (truncated || lines.length > 3500) viewer.append(el('div', 'banner', t('仅预览部分差异，恢复前请核对完整路径。')))
      } catch (err) {
        if (token === generation) empty(viewer, localMessage(err.message))
      }
    }
    try {
      const { entries } = await api('saved', { kind })
      if (seq !== generation) return
      if (!entries.length) {
        empty(list, shelf ? t('暂无搁置') : t('暂无储藏'))
        return empty(viewer, t('先在「提交」中勾选文件'), shelf ? t('点「搁置」保存到当前工作树') : t('点「储藏」保存到 Git Stash'), 'layers')
      }
      list.replaceChildren()
      for (const item of entries) {
        if (item.autoTitle === 'rollback') item.name = t('回滚备份 · {0} 个文件', item.count)
        if (item.autoTitle === 'shelf') item.name = t('未命名搁置')
        if (item.autoTitle === 'corrupt') item.name = t('损坏的搁置记录')
        const row = el('button', 'saved-row')
        row.title = item.name + '\n' + item.id
        row.append(el('strong', 'truncate', item.name), el('small', 'truncate',
          item.branch + (item.date ? ' · ' + time(item.date) : '')))
        row.onclick = () => inspect(row, item)
        list.append(row)
      }
      const index = Math.max(0, entries.findIndex(item => item.id === selectedId))
      await inspect(list.children[index], entries[index])
    } catch (err) {
      if (seq === generation) empty(list, localMessage(err.message))
    }
  }

  $('newList').onclick = () => edit()
  $('moveFiles').onclick = () => move(visibleSelection())
  for (const op of Object.keys(actions)) $(op).onclick = () => park(op)
  return { edit, move, park, changeFiles, showSaved, scope }
}
