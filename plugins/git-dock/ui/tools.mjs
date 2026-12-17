import { hasConflictMarkers, mergeControls, preference } from './extras.mjs'
import { t, localMessage } from './i18n.mjs'
import { button, el, icon, setTip, toolButton } from './view.mjs'
import { pushReview, pushTargetField } from './push.mjs'

export function createTools({ api, perform, modal, getState, selectedFiles, matchesFilter, failedReview, setWriteAccess, run, locked, openTree, draftKey }) {
  const $ = id => document.getElementById(id)
  const describe = files => files.map(({ path, stamp, partial }) => partial ? { path, stamp, partial } : { path, stamp })
  const note = (text, cls = 'hint') => el('p', cls, text)
  const stagedFiles = () => getState().files.filter(f => !f.system && (!f.reason || f.mixed) && f.status[0] !== '.' && f.status !== '??')
  const context = s => s.root + ' · ' + (s.branch || 'HEAD') + ' · ' + s.head.slice(0, 9)

  const conflictDrafts = new Map()
  const pushes = new Map()

  function action(id, title, fn, glyph) {
    const node = button(title, glyph, fn, title)
    node.id = id
    node.className = 'outline'
    return node
  }

  function page(title, confirm, fn, danger = false) {
    if ($('dialog').open) $('dialog').close()
    const box = modal(title, confirm || t('关闭'), fn, danger ? 'danger' : 'primary')
    $('ok').hidden = !confirm
    // Use a fresh container to discard responses from a previous dialog.
    const content = el('div', 'tool-page')
    box.append(content)
    return content
  }

  function field(id, title, tag = 'input') {
    const node = el(tag, 'field')
    node.id = id
    node.setAttribute('aria-label', title)
    if (tag !== 'select') node.placeholder = title
    return node
  }

  function fileList(files, read, selection) {
    const list = el('div', 'review-files scroll')
    for (const file of files) {
      const item = el('details')
      const title = el('summary')
      if (selection) {
        const { included, update } = selection
        const include = el('input')
        include.type = 'checkbox'
        include.checked = included.has(file)
        include.setAttribute('aria-label', t('选择 {0}', file.path))
        include.onclick = e => e.stopPropagation()
        include.onchange = () => {
          if (include.checked) included.add(file)
          else included.delete(file)
          update()
        }
        title.append(include)
      }
      title.append(el('code', '', file.status), el('span', '', file.path))
      if (file.partial) title.append(el('code', '', t('已选 {0} / {1} 处', file.partial.count, file.partial.total)))
      const patch = el('pre', 'review-patch scroll')
      item.append(title, patch)
      item.ontoggle = async () => {
        if (!item.open || patch.textContent || !item.isConnected) return
        patch.textContent = t('正在读取差异…')
        try {
          const result = await read(file)
          if (file.partial) {
            const { patchId, rows } = file.partial
            if (result.patchId !== patchId) throw new Error(t('仓库或文件已变化，请刷新后重新确认。'))
            const lines = result.patch.split('\n')
            patch.textContent = rows.map((row, i) => {
              const separator = i && row !== rows[i - 1] + 1 ? '⋯\n' : ''
              return separator + lines[row]
            }).join('\n')
          } else patch.textContent = result.patch || t('没有可显示的文本差异')
          if (result.truncated) item.append(note(t('仅预览部分差异，提交仍包含整个版本。'), 'caution'))
        } catch (err) { patch.textContent = localMessage(err.message) }
      }
      list.append(item)
    }
    return list
  }

  function review(both = false, op = 'commit') {
    const s = getState()
    const index = op === 'commitIndex'
    const amend = op === 'amend'
    const retry = failedReview(op)
    const selected = new Map(selectedFiles().map(f => [f.path, f]))
    const files = index ? stagedFiles().map(f => {
      const previous = retry?.head === s.head && retry.selection.get(f.path)
      const partial = selected.get(f.path)?.partial || (previous?.stamp === f.stamp && previous.partial)
      return partial ? { ...f, partial } : f
    }) : [...selected.values()]
    const included = new Set(index && retry
      ? files.filter(f => retry.head === s.head && retry.selection.get(f.path)?.stamp === f.stamp)
      : index && selected.size ? files.filter(f => selected.has(f.path)) : files)
    const message = field('reviewMessage', t('提交信息'), 'textarea')
    message.value = index && retry ? retry.message : $('message').value
    message.maxLength = 10000
    const title = amend ? t('修订上次提交 · Amend') : index ? t('提交暂存版本') : t('确认提交范围')
    const confirm = amend ? (both ? t('修订并推送') : t('确认修订')) : both ? t('提交并预览推送') : t('提交')
    const box = page(title, confirm, () => {
      perform(op, { files: describe([...included]), message: message.value, confirmed: true }, '正在提交…', both)
    }, amend)
    if (amend) box.append(note(t('此操作会改写本地历史。已共享的提交请使用 Revert。'), 'caution'))
    const count = el('strong')
    const excluded = note('', 'caution')
    function update() {
      count.textContent = t('{0} 个文件', included.size)
      const hidden = [...included].filter(file => !matchesFilter(file.path)).length
      excluded.hidden = !hidden
      excluded.textContent = hidden ? t('本次提交包含筛选隐藏的 {0} 个文件', hidden) : ''
      $('ok').disabled = (!amend && !included.size) || !message.value.trim()
    }
    box.append(note(context(s)), count, note(amend && !files.length ? t('未勾选文件，仅修改提交信息。') : files.some(f => f.partial)
      ? t('部分选择的文件只提交勾选的改动。展开文件核对提交内容。')
      : index ? t('仅提交下列勾选的暂存版本，保留未暂存编辑和其他暂存项。')
      : t('按磁盘上的完整文件提交。展开文件查看差异。')))
    if (index && !retry) box.append(note(selected.size
      ? t('仅预选主面板已勾选的暂存文件。') : t('主面板未勾选文件，已预选全部可提交的暂存版本。'), 'caution'))
    box.append(excluded)
    if (retry && index) box.append(note(t('已恢复上次失败的说明，仅勾选版本未变的原选文件。请重新核对。'), 'caution'))
    if (retry && retry.message !== $('message').value) {
      const alternate = index ? $('message').value : retry.message
      if (alternate) box.append(action('useAlternateMessage', index ? t('使用主面板说明') : t('恢复上次失败的说明'), () => {
        message.value = alternate
        update()
        message.focus()
      }))
    }
    box.append(fileList(files, f => api('diff', { path: f.path, layer: index && !f.partial ? 'index' : 'all' }),
      index ? { included, update } : null), message)
    message.oninput = update
    update()
  }

  function stagingLayer(file, layer) {
    if (!file.regular || file.system || (file.reason && !file.mixed) ||
        !['.M', 'M.', 'A.', 'AM', 'MM', '??'].includes(file.status)) return
    return layer === 'index' || file.status.endsWith('.') ? 'index' : 'work'
  }

  function lineTools(file, initialLayer, hunk) {
    const choices = field('lineLayer', t('选择差异'), 'select')
    if (['.M', 'MM', 'AM', '??'].includes(file.status)) choices.add(new Option(t('暂存所选行'), 'work'))
    if (['M.', 'MM', 'A.', 'AM'].includes(file.status)) choices.add(new Option(t('取消暂存所选行'), 'index'))
    if (file.status === '.M' && getState().head) choices.add(new Option(t('备份并回滚所选行'), 'rollback'))
    if (!$('amendQuick').checked && ['.M', '??'].includes(file.status)) choices.add(new Option(t('提交所选行'), 'commit'))
    if (initialLayer) choices.value = initialLayer
    const message = field('lineMessage', t('提交信息'), 'textarea')
    message.value = $('message').value
    message.maxLength = 10000
    const hint = note(t('仅暂存并提交此文件选中的行。提交失败时请检查暂存区。'), 'caution')
    const rows = new Set()
    const box = page(t('按块或按行暂存'), t('暂存所选行'), () => {
      if (choices.value === 'commit') return perform('commitLines', {
        files: describe([file]), layer: 'work', rows: [...rows], message: message.value, confirmed: true
      }, '正在提交…')
      const rollback = choices.value === 'rollback'
      perform(rollback ? 'rollbackLines' : 'stageLines', {
        files: describe([file]), layer: rollback ? 'work' : choices.value, rows: [...rows], confirmed: true
      }, rollback ? '正在回滚…' : '正在更新暂存区…')
    })
    const body = el('div', 'pick-lines scroll')
    const count = el('span', 'hint')
    box.append(note(file.path, 'target'), choices,
      note(t('替换一行时请同时勾选删除行和新增行。完成后使用「提交暂存版本」。')), body, count, hint, message)
    let seq = 0
    message.oninput = update
    function update() {
      hint.hidden = message.hidden = choices.value !== 'commit'
      $('ok').disabled = !rows.size || (!message.hidden && !message.value.trim())
      count.textContent = t('已选 {0} 行', rows.size)
    }
    choices.onchange = async () => {
      const target = hunk
      hunk = null
      const token = ++seq
      $('ok').querySelector('span').textContent = choices.selectedOptions[0].text
      $('ok').className = choices.value === 'rollback' ? 'danger' : 'primary'
      rows.clear()
      update()
      body.textContent = t('正在读取差异…')
      try {
        const { patch, selectable } = await api('diff', { path: file.path, layer: choices.value === 'index' ? 'index' : 'work' })
        if (!box.isConnected || token !== seq) return
        body.replaceChildren()
        if (!selectable) {
          body.append(note(t('仅支持完整预览的普通 UTF-8 文本变更，请按文件处理其他类型。'), 'caution'))
          return
        }
        let group, preset
        for (const [i, line] of patch.split('\n').entries()) {
          const hunk = line.startsWith('@@ ')
          if (hunk) group = []
          if (!group || !line) continue
          const add = line.startsWith('+'), remove = line.startsWith('-')
          const row = el('label', hunk ? 'hunk' : add ? 'add' : remove ? 'remove' : '')
          if (hunk || add || remove) {
            const check = el('input', hunk ? 'pick-hunk' : 'pick-line')
            check.type = 'checkbox'
            if (hunk && line === target) preset = check
            const block = group
            block.push({ check, i })
            check.onchange = () => {
              for (const child of block.slice(1)) {
                if (hunk) child.check.checked = check.checked
                if (child.check.checked) rows.add(child.i)
                else rows.delete(child.i)
              }
              const n = block.slice(1).filter(child => child.check.checked).length
              block[0].check.checked = n === block.length - 1
              block[0].check.indeterminate = n > 0 && n < block.length - 1
              update()
            }
            row.append(check)
          } else row.append(el('span', 'spacer'))
          row.append(el('code', '', line))
          body.append(row)
        }
        if (preset) {
          preset.click()
          preset.scrollIntoView?.({ block: 'center' })
        }
      } catch (err) {
        if (token === seq) body.textContent = localMessage(err.message)
      }
    }
    choices.onchange()
  }

  function attachDiff(header, file, layer, reload) {
    if (!file) return
    if (file.dual) {
      const select = field('diffLayer', t('选择差异'), 'select')
      select.add(new Option(t('已暂存'), 'index'))
      select.add(new Option(t('未暂存'), 'work'))
      select.add(new Option(t('全部变更'), 'all'))
      select.value = layer
      select.onchange = () => reload(select.value)
      header.append(select)
      if (layer === 'all') return
    }
    const singleLayer = stagingLayer(file, layer)
    if (!singleLayer) return
    const undo = singleLayer === 'index'
    return hunk => {
      const action = toolButton(t(undo ? '取消暂存此块…' : '暂存此块…'), undo ? 'undo' : 'plus',
        () => lineTools(file, singleLayer, hunk))
      action.className = 'hunk-action'
      setWriteAccess(action)
      return action
    }
  }

  function originalFiles(hash, detail) {
    return fileList(detail.files, f => api('diff', { hash, path: f.path }))
  }

  async function undoCommit() {
    const s = getState()
    const title = t('撤销最近提交并保留改动')
    const box = page(title, title, () => perform('undo', { confirmed: true }, '正在撤销…'), true)
    $('ok').disabled = true
    box.append(note(context(s)), note(t('此操作会改写本地历史。已共享的提交请使用 Revert。'), 'caution'))
    try {
      const detail = await api('detail', { hash: s.head })
      if (!box.isConnected || s !== getState()) return
      box.append(note(t('原提交 · {0} 个文件', detail.files.length)), originalFiles(s.head, detail),
        note(detail.message, 'target'), note(t('分支回到第一父提交，磁盘内容不变，撤销的改动保留在暂存区。')))
      $('ok').disabled = detail.range[0] === '--root'
    } catch (err) { box.append(note(localMessage(err.message), 'danger')) }
  }

  function rangeHistory({ base, tip, commits, count }, render) {
    const history = el('div')
    let shown = 0
    const more = action('moreReview', t('加载更多提交'), async () => {
      more.disabled = true
      try {
        const page = await api('rangeLog', { base, tip, offset: shown })
        append(page.commits)
      } catch (err) { history.append(note(localMessage(err.message), 'danger')) }
      finally { more.disabled = false }
    })
    function append(rows) {
      for (const row of rows) history.append(render(row))
      shown += rows.length
      more.hidden = shown >= count || !rows.length
    }
    append(commits)
    return [history, more]
  }

  function rangeView(result) {
    const { base, tip, count, files } = result
    const summary = el('div', 'range-summary')
    const [history, more] = rangeHistory(result, row => {
      const line = el('div')
      line.append(el('code', '', row.hash.slice(0, 9)), el('span', '', row.subject), el('small', '', row.author))
      line.title = row.hash
      return line
    })
    history.className = 'range-commits scroll'
    summary.append(note((base ? base.slice(0, 10) : '∅') + ' → ' + tip.slice(0, 10), 'target'),
      el('strong', '', t('目标独有的提交 · {0}', count)), history, more,
      el('strong', '', t('累计差异 · {0} 个文件', files.length)),
      fileList(files, f => api('rangeDiff', { base, tip, path: f.path })))
    return summary
  }

  const pushHints = {
    pending: '点击查看推送预览',
    checking: '正在检查远端…',
    ready: '推送预览已就绪，点击查看',
    failed: '推送未完成，点击查看详情',
    rejected: '推送被拒绝，点击查看详情',
    pushing: '正在推送至 {0}…',
    success: '已推送至 {0}'
  }

  function isDefaultPush(s, { ref, remote, target }) {
    return (!ref || ref === 'refs/heads/' + s.branch) && (!target || (remote === s.pushRemote && target === s.pushTarget))
  }

  function savedPush(s) {
    const key = draftKey(s)
    const pending = pushes.get(key)
    if (!pending) return {}
    const { ref, remote, target, revision, oid } = pending
    const chosen = ref && s.refs.find(r => r.ref === ref)
    const synced = pending.status === 'ready' && pending.pushAhead > 0 && s.pushAhead === 0 && isDefaultPush(s, pending)
    if (synced || (ref && !chosen) || (remote && !s.remotes.some(r => r.name === remote))) {
      pushes.delete(key)
      return {}
    }
    if (revision && (revision !== s.revision || oid !== (chosen?.oid ?? s.head))) {
      return { chosen, pending: { status: 'pending', ref, remote, target } }
    }
    return { chosen, pending }
  }

  function showPush() {
    const s = getState()
    if (!s) return
    const node = $('push')
    const { chosen, pending = {} } = savedPush(s)
    const status = node.disabled && pending.status !== 'pushing' ? undefined
      : pending.status || (s.pushAhead > 0 ? 'pending' : undefined)
    if (node.dataset.state !== status) {
      if (status) node.dataset.state = status
      else delete node.dataset.state
      node.replaceChildren(icon(status === 'success' ? 'check' : 'upload'))
    }
    if (!status) {
      if (!node.disabled) setTip(node, t(node.dataset.hint))
      return
    }
    if (status === 'pending' && s.pushAhead > 0 && isDefaultPush(s, pending)) {
      setTip(node, t('有 {0} 个提交待推送', s.pushAhead) + ' · ' + s.pushRemote + '/' + s.pushTarget)
      return
    }
    const branch = chosen?.name || s.branch
    const route = pending.target ? ' · ' + branch + ' → ' + pending.remote + '/' + pending.target : ''
    const count = pending.count ? ' · ' + t('有 {0} 个提交待推送', pending.count) : ''
    setTip(node, t(pushHints[status], pending.destination) + count + route)
  }

  function rememberPush(s, value) {
    const key = draftKey(s)
    if (value) pushes.set(key, value)
    else pushes.delete(key)
    if (value?.status === 'success') window.setTimeout(() => {
      if (pushes.get(key) === value) rememberPush(s, null)
    }, 2000)
    showPush()
  }

  function resumePush() {
    const state = getState()
    if (locked()) return
    const { chosen, pending } = savedPush(state)
    if (!pending || pending.status === 'success') return pushDialog()
    pushDialog({ chosen, previous: pending })
  }

  function floating() {
    const dialog = $('dialog')
    if (dialog.show) {
      dialog.close()
      dialog.show()
    }
    dialog.classList.add('floating')
  }

  function pushDialog({ chosen, previous } = {}) {
    const state = getState()
    const source = chosen ? { ref: chosen.ref, oid: chosen.oid } : {}
    const s = chosen ? { ...state, ...chosen.pushDefaults, branch: chosen.name, head: chosen.oid,
      upstream: chosen.upstream.replace(/^refs\/(heads|remotes)\//, ''),
      gone: !!chosen.upstream && !state.refs.some(r => r.ref === chosen.upstream) } : state
    const remote = previous?.remote ?? s.pushRemote
    const destination = s.remotes.find(r => r.name === remote)
    const label = el('code', 'truncate', remote || '—')
    label.id = 'pushRemote'
    label.title = t('推送远端') + ' · ' + label.textContent
    const target = field('pushTarget', t('目标分支'))
    target.value = previous?.target ?? s.pushTarget
    target.disabled = !destination
    const address = el('code', 'hint truncate')
    address.title = address.textContent = destination?.target || t('未找到可推送的远端')
    const route = el('span', 'target truncate')
    const preview = el('div', 'push-preview')
    let plan, timer, seq = 0
    const box = page(t('推送分支'), t('确认推送'), () => perform('push', plan, '正在推送至 {0}…'))
    box.classList.add('push-page')
    floating()

    function current(token) {
      return token === seq && box.isConnected && $('dialog').open && getState() === state
    }

    function showError(pending) {
      const actions = el('div', 'row')
      actions.append(action('retryPush', t('重试'), () => reset(), 'refresh'))
      if (pending.status === 'rejected' && s.branch === state.branch && state.upstream &&
          remote === state.remote && pending.target === state.target) {
        const update = action('retryUpdate', t('更新后重新预览'), () => updateDialog(true), 'download')
        update.disabled = $('update').disabled
        actions.append(update)
      }
      preview.replaceChildren(note(localMessage(pending.error), 'danger'), actions)
    }

    async function inspect(token, cached) {
      if (!current(token)) return
      if (cached?.error) return showError(cached)
      const branch = target.value.trim()
      preview.textContent = t('正在检查远端…') + ' ' + t('可关闭窗口，稍后点击工具栏的「推送」查看结果。')
      const pending = cached || {
        ref: source.ref, oid: s.head, remote, target: branch, revision: state.revision, status: 'checking',
        pushAhead: state.pushAhead,
        promise: run(state, 'pushPreview', { ...source, remote, target: branch }, '正在检查远端…')
      }
      if (!cached) rememberPush(state, pending)
      try {
        const result = await pending.promise
        const ready = result.commits.length > 0 && s.head === result.tip
        if (ready) {
          pending.status = 'ready'
          pending.count = result.count
        } else if (pushes.get(draftKey(state)) === pending) {
          pushes.delete(draftKey(state))
          if (result.tip === state.head && !result.commits.length && isDefaultPush(state, pending)) state.pushAhead = 0
        }
        if (!current(token)) return
        plan = { ...source, remote, target: branch, base: result.base, reviewId: result.reviewId, confirmed: true }
        preview.replaceChildren()
        if (!result.base) preview.append(note(t('远端不存在该分支，将新建分支。下方列出完整可达历史。'), 'caution'))
        if (!result.commits.length) preview.append(note(t('没有待推送的提交')))
        else {
          preview.append(pushReview(api, result, route.textContent, s.name, rangeHistory))
          route.hidden = true
        }
        $('ok').disabled = !ready
      } catch (err) {
        pending.status = /目标包含本地没有的提交|non-fast-forward|fetch first/i.test(err.message) ? 'rejected' : 'failed'
        pending.error = err.message
        delete pending.promise
        if (current(token)) showError(pending)
      } finally {
        showPush()
      }
    }

    function reset({ typing, composing, cached } = {}) {
      const token = ++seq
      window.clearTimeout(timer)
      plan = null
      $('ok').disabled = true
      preview.replaceChildren()
      route.hidden = false
      route.title = route.textContent = s.branch + ' → ' + label.textContent + '/' + target.value.trim()
      if (!destination || !target.value.trim() || composing) return
      if (typing) timer = window.setTimeout(() => inspect(token), 300)
      else inspect(token, cached)
    }
    const fields = el('div', 'row tool-fields')
    fields.append(icon('branch'), label, el('span', 'hint', ':'), pushTargetField(target, s.refs, remote, reset))
    const info = el('details')
    const heading = el('summary')
    heading.append(icon('right'), route, address)
    info.append(heading, note(context(s)), note(s.upstream
      ? t('拉取上游：{0}。推送目标可单独选择。', s.upstream) : t('首次推送将建立上游跟踪关系。')))
    info.append(action('dismissPush', t('放弃预览'), () => {
      rememberPush(state, null)
      $('dialog').close()
    }, 'close'))
    box.append(fields, info)
    if (!destination) box.append(note(t('请在 Git 中设置 branch.{0}.pushRemote 后刷新。', s.branch), 'caution'))
    if (s.gone) box.append(note(t('上游引用缺失，请先抓取核对。'), 'caution'))
    box.append(preview, note(t('将推送该分支所有未同步的提交，不包含工作区变更。')))
    reset({ cached: previous?.promise || previous?.error ? previous : null })
  }

  function compareBranch(chosen) {
    const s = getState()
    const box = page(t('比较分支'), null)
    floating()
    const fields = el('div', 'row tool-fields')
    const from = field('compareFrom', t('起始引用'), 'select')
    const to = field('compareTo', t('目标引用'), 'select')
    for (const node of [from, to]) {
      if (s.head) node.add(new Option('HEAD · ' + (s.branch || s.head.slice(0, 9)), 'HEAD'))
      for (const r of s.refs) node.add(new Option(r.ref.slice(5), r.ref))
    }
    to.value = chosen.ref
    const results = el('div')
    let seq = 0
    async function load() {
      const token = ++seq
      results.textContent = t('正在读取差异…')
      try {
        const result = await api('compare', { from: from.value, to: to.value })
        if (token === seq) results.replaceChildren(rangeView(result))
      } catch (err) {
        if (token === seq) results.textContent = localMessage(err.message)
      }
    }
    from.onchange = to.onchange = load
    fields.append(from, action('swapRefs', '⇄', () => {
      const temp = to.value
      to.value = from.value
      from.value = temp
      load()
    }), to)
    box.append(fields, note(t('按本地引用比较两端快照，不切换分支。')), results)
    load()
  }

  async function compareWorktree(chosen) {
    const data = { ref: chosen.ref, oid: chosen.oid }
    const box = page(t('与工作区比较差异'), null)
    floating()
    const results = el('div', '', t('正在读取差异…'))
    box.append(note(chosen.name + ' · ' + chosen.oid.slice(0, 9) + ' → ' + getState().root, 'target'), results)
    try {
      const { files } = await api('compareWorktree', data)
      if (!box.isConnected) return
      results.replaceChildren(el('strong', '', t('累计差异 · {0} 个文件', files.length)),
        fileList(files, f => api('compareWorktree', { ...data, path: f.path, untracked: f.untracked, restored: f.restored })))
    } catch (err) { results.textContent = localMessage(err.message) }
  }

  function branchDialog(op, branch, dest) {
    const s = getState()
    const data = { ref: branch.ref, oid: branch.oid, previous: branch.upstream, confirmed: true }
    const label = r => r.name + ' · ' + r.oid.slice(0, 9)
    const current = s.branch + ' · ' + s.head.slice(0, 9)
    const progress = {
      worktree: '正在创建工作树…', deleteRemote: '正在删除远端分支…', pullMerge: '正在拉取并合并…',
      rebase: '正在变基…', checkoutRebase: '正在变基…', pullRebase: '正在拉取并变基…'
    }
    const apply = (values = {}) => perform(op, { ...data, ...values }, progress[op] || '正在更新分支…')
    if (op === 'worktree') {
      const name = field('worktreeBranch', t('新分支名'))
      const folder = field('worktreeFolder', t('新目录名'))
      const path = note('', 'target')
      const box = page(t('新建工作树'), t('新建工作树'), () =>
        apply({ name: name.value.trim(), folder: folder.value.trim() }))
      box.append(note(label(branch), 'target'), note(t('在仓库旁新建目录和独立分支，不切换当前工作区。')),
        name, folder, path)
      name.oninput = folder.oninput = () => {
        const dir = folder.value.trim()
        path.textContent = s.root.replace(/[^/\\]+$/, '') + dir
        $('ok').disabled = !name.value.trim() || !dir || /^[.]|[\\/:<>"|?*\x00-\x1f\x7f]/.test(dir)
      }
      name.oninput()
      name.focus()
      return
    }
    if (op === 'deleteRemote') {
      const input = field('remoteBranchName', t('完整远端分支名'))
      const box = page(t('删除远端分支'), t('删除远端分支'), () => apply({ typed: input.value }), true)
      const remote = s.remotes.find(r => branch.name.startsWith(r.name + '/'))
      box.append(note(label(branch), 'target'), note(remote?.target),
        note(t('这会删除服务器上的分支，影响所有协作者。请输入「{0}」确认。', branch.name), 'caution'), input)
      input.oninput = () => { $('ok').disabled = input.value !== branch.name }
      input.oninput()
      input.focus()
      return
    }
    if (op === 'updateBranch' || op === 'checkoutUpdate') {
      const checkout = op === 'checkoutUpdate'
      const box = page(checkout ? t('检出并更新') : t('更新分支'), t('快进更新'), () => apply())
      box.append(note(branch.upstream.replace(/^refs\/remotes\//, '') + ' → ' + label(branch), 'target'),
        note(t('抓取上游并仅允许快进。如果分支已分叉则停止，不自动合并或变基。')),
        note(checkout ? t('将切换到该分支。') : t('只更新所选分支，不切换工作区。')))
      if (checkout) offerSave(box, data)
      return
    }
    const checkout = op === 'checkoutRebase'
    const pull = op === 'pullRebase' || op === 'pullMerge'
    const merge = op === 'pullMerge'
    const title = merge ? t('使用合并拉取到「{0}」', s.branch) : pull ? t('使用变基拉取到「{0}」', s.branch)
      : checkout ? t('检出并变基到「{0}」', s.branch) : t('将「{0}」变基到「{1}」', s.branch, branch.name)
    if (checkout && branch.type === 'remotes') {
      data.localRef = dest === branch ? '' : dest.ref
      data.localOid = dest === branch ? '' : dest.oid
    }
    const box = page(title, merge ? t('确认合并') : t('确认变基'), () => apply(), !merge)
    const source = pull ? t('「{0}」的最新提交', branch.name) : label(branch)
    if (pull) box.append(note(t('先抓取「{0}」，再整合到当前分支。', branch.name)))
    if (checkout) box.append(note(dest.type === 'remotes' ? t('将建立本地跟踪分支并切换。') : t('将切换到「{0}」。', dest.name)))
    if (merge) {
      box.append(note(source + ' → ' + current, 'target'), note(t('能快进时直接更新，分叉时可能创建合并提交。')))
    } else {
      box.append(note(t('将「{0}」变基到「{1}」', checkout ? label(dest) : current, checkout ? current : source), 'target'),
        note(t('变基会改写本地提交，请勿改写已共享的历史。不会自动推送。'), 'caution'))
      offerSave(box, data)
    }
  }

  function manageBranch(chosen, command) {
    const s = getState()
    const { name, ref, oid, upstream } = chosen
    const label = name + ' · ' + oid.slice(0, 9)
    function open(op, title, caption, input, data) {
      const form = page(title, title, () => perform(op, { ref, oid, previous: upstream, confirmed: true, ...data() },
        '正在更新分支…'), op === 'deleteBranch')
      form.append(note(context(s)), note(label, 'target'), note(caption))
      if (input) form.append(input)
    }
    function rename() {
      const input = field('branchName', t('新分支名'))
      input.value = name
      open('renameBranch', t('重命名分支'), t('仅重命名本地分支。'), input, () => ({ name: input.value.trim() }))
      input.oninput = () => { $('ok').disabled = !input.value.trim() || input.value.trim() === name }
      input.oninput()
      input.select()
    }
    function track() {
      const select = field('upstreamRef', t('目标分支'), 'select')
      select.add(new Option(t('取消跟踪'), ''))
      for (const r of s.refs.filter(r => r.type === 'remotes')) select.add(new Option(r.name, r.ref))
      select.value = upstream
      if (select.selectedIndex < 0) select.value = ''
      open('trackBranch', t('修改跟踪关系'), t('当前上游：{0}', upstream || '—'), select, () => ({
        upstream: select.value, upstreamOid: s.refs.find(r => r.ref === select.value)?.oid
      }))
      select.onchange = () => { $('ok').disabled = select.value === upstream }
      select.onchange()
    }
    function remove() {
      open('deleteBranch', t('删除本地分支'), t('仅可删除已合入当前分支的其他本地分支。'), null, () => ({}))
    }
    if (command === 'renameBranch') return rename()
    if (command === 'trackBranch') return track()
    if (command === 'untrackBranch') return open('trackBranch', t('取消跟踪'), t('当前上游：{0}', upstream),
      null, () => ({ upstream: '' }))
    if (command === 'deleteBranch') return remove()
    const box = page(t('管理本地分支'), null)
    const del = action('deleteBranch', t('删除本地分支'), remove, 'trash')
    del.className = 'danger'
    del.disabled = name === s.branch || !s.branch
    box.append(note(label, 'target'), action('renameBranch', t('重命名分支'), rename, 'edit'),
      action('trackBranch', t('修改跟踪关系'), track, 'branch'), del)
  }

  function commitLabel(commit) {
    return commit.hash.slice(0, 12) + ' · ' + commit.subject
  }

  function createTag(commit) {
    const s = getState()
    const name = field('tagName', t('标签名'))
    const box = page(t('新建标签…'), t('创建本地标签'), () =>
      perform('createTag', { hash: commit.hash, name: name.value.trim(), confirmed: true }, '正在创建标签…'))
    box.append(note(context(s)), note(commitLabel(commit), 'target'), name, note(t('只创建本地轻量标签，不推送。')))
    name.oninput = () => {
      const value = name.value.trim()
      $('ok').disabled = !value || value.startsWith('-') || s.refs.some(r => r.ref === 'refs/tags/' + value)
    }
    name.oninput()
    name.focus()
  }

  async function resetSoft(commit) {
    const s = getState()
    const box = page(t('软重置到此提交…'), t('确认软重置'), () =>
      perform('resetSoft', { hash: commit.hash, confirmed: true }, '正在撤销…'), true)
    $('ok').disabled = true
    box.append(note(context(s)), note(commitLabel(commit), 'target'),
      note(t('将撤回下列提交，文件留在磁盘，改动保留在暂存区。仅限未共享的提交。'), 'caution'))
    const status = note(t('正在加载…'))
    box.append(status)
    try {
      const result = await api('resetPreview', { hash: commit.hash, revision: s.revision })
      if (!box.isConnected || getState() !== s) return
      status.replaceWith(rangeView(result))
      if (s.files.some(f => !f.system || f.status !== '??')) box.append(note(t('请先提交或收起本地变更。'), 'danger'))
      else $('ok').disabled = !result.count || locked()
    } catch (err) { status.replaceWith(note(localMessage(err.message), 'danger')) }
  }

  async function revertCommit(commit, cached) {
    const s = getState()
    const title = t('反向提交 · Revert')
    const box = page(title, title, () =>
      perform('revert', { hash: commit.hash, confirmed: true }, '正在应用变更…'), true)
    $('ok').disabled = true
    box.append(note(context(s)), note(commitLabel(commit), 'target'), note(t('创建反向提交，不改写已有历史。'), 'caution'))
    if (commit.parents.length > 1) box.append(note(t('与第一父提交比较')))
    const status = note(t('正在加载…'))
    box.append(status)
    try {
      const detail = cached?.range?.[1] === commit.hash ? cached : await api('detail', { hash: commit.hash })
      if (!box.isConnected || getState() !== s) return
      if (!detail.files.length) return status.replaceWith(note(t('此提交没有文件变化'), 'caution'))
      status.replaceWith(originalFiles(commit.hash, detail))
      if (s.files.some(f => !f.system || f.status !== '??')) box.append(note(t('请先提交或收起本地变更。'), 'danger'))
      else $('ok').disabled = locked()
    } catch (err) { status.replaceWith(note(localMessage(err.message), 'danger')) }
  }

  function historyActions(commit, detail, path) {
    const s = getState()
    const box = page(t('历史操作'), null)
    const label = commitLabel(commit)
    const pick = action('cherryPick', t('挑选提交 · Cherry-pick'), () => pickCommits([commit], detail), 'cherry')
    const revert = action('revert', t('反向提交 · Revert'), () => revertCommit(commit, detail), 'undo')
    pick.disabled = revert.disabled = !s.head || !s.branch || !detail.files.length
    const file = detail.files.find(f => f.path === path)
    const title = t('恢复所选文件')
    const restore = action('restoreFile', title, () => {
      const form = page(title, title, () => perform('restoreFile', { hash: commit.hash, path, confirmed: true },
        '正在应用变更…'), true)
      form.append(note(context(s)), note(label, 'target'), note(file.status === 'D'
        ? t('恢复删除前的文件到工作区，未暂存。') : t('恢复此版本到工作区，不覆盖未提交的修改。'), 'caution'))
      if (commit.parents.length > 1) form.append(note(t('与第一父提交比较')))
      form.append(note(path, 'target'))
    }, 'restore')
    restore.disabled = !s.head || !file
    box.append(note(label, 'target'), pick, revert, restore)
    if (path) box.append(note(path))
  }

  function warning(s) {
    const bar = $('warning')
    bar.hidden = !s.blocked
    bar.replaceChildren()
    if (!s.blocked) return
    if (s.operation && !['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge'].includes(s.operation)) {
      bar.textContent = t('{0}，请先在终端处理。', localMessage(s.blocked))
      return
    }
    const conflicts = s.files.filter(f => f.conflict)
    bar.append(el('span', '', localMessage(s.blocked)))
    if (conflicts.length) bar.append(action('resolveConflicts', t('解决冲突 · {0}', conflicts.length),
      () => resolveConflicts(s, conflicts), 'merge'))
    if (!s.operation) return
    function finish(abort) {
      const title = abort ? t('中止操作') : t('继续操作')
      const box = page(title, title, () => perform(abort ? 'abortOperation' : 'continueOperation',
        { confirmed: true, token: s.operationToken }, '正在应用变更…'), abort)
      box.append(note(localMessage(s.blocked)), note(abort
        ? t('将中止当前操作并放弃冲突处理结果。请先备份操作开始后所做的编辑。')
        : t('将用当前全部暂存内容继续。请展开核对文件。'), 'caution'), note(context(s)))
      box.append(fileList(s.files.filter(f => f.conflict || (f.status !== '??' && (abort || !f.status.startsWith('.')))),
        file => api('diff', { path: file.path, layer: abort ? 'all' : 'index' })))
    }
    const next = action('continueOperation', t('继续操作'), () => finish(false), 'check')
    next.disabled = !!conflicts.length
    bar.append(next, action('abortOperation', t('中止操作'), () => finish(true), 'close'))
  }

  function resolveConflicts(s, files) {
    const select = field('conflictPath', t('冲突文件'), 'select')
    for (const f of files) select.add(new Option(f.path, f.path))
    const body = el('div')
    let seq = 0, result, choice, panes
    const box = page(t('解决冲突'), t('应用并暂存'), () => {
      const text = choice.value !== 'edit' ? undefined :
        (panes.work.includes('\r\n') && !/(^|[^\r])\n/.test(panes.work) ? result.value.replaceAll('\n', '\r\n') : result.value)
      perform('resolve', { path: select.value, token: s.operationToken, choice: choice.value, text, confirmed: true },
        '正在更新暂存区…')
    }, true)
    box.append(note(context(s)), select, body)
    select.onchange = async () => {
      const token = ++seq
      const path = select.value
      $('ok').disabled = true
      body.textContent = t('正在读取差异…')
      try {
        const data = await api('conflict', { revision: s.revision, token: s.operationToken, path })
        if (token !== seq || !box.isConnected || getState() !== s) return
        panes = data
        const rebasing = s.operation === 'rebase-merge'
        const ours = rebasing ? t('新基线及已重放提交') : t('当前版本')
        const theirs = rebasing ? t('正在重放的提交') : t('传入版本')
        const draft = JSON.stringify([s.root, s.head, path, files.find(f => f.path === path).stamp])
        const editable = !data.binary && data.work !== null
        const content = key => data[key] === null ? t('已删除或不存在') : data.binary ? t('二进制文件') : data[key]
        const grid = el('div', 'conflict-grid')
        function pane(name, node) {
          const section = el('section')
          const header = el('div', 'row')
          header.append(el('strong', 'grow', name))
          section.append(header, node)
          grid.append(section)
          return header
        }
        const left = el('pre', 'review-patch scroll', content('ours'))
        const right = el('pre', 'review-patch scroll', content('theirs'))
        result = field('mergedText', t('合并结果'), 'textarea')
        result.spellcheck = false
        result.wrap = 'off'
        const leftBar = pane(ours, left)
        const center = pane(t('合并结果'), result)
        const rightBar = pane(theirs, right)
        const base = el('details')
        const heading = el('summary')
        heading.append(icon('right'), el('span', '', t('共同基线')))
        base.append(heading, el('pre', 'review-patch scroll', content('base')))
        choice = field('resolution', t('解决方式'), 'select')
        if (!editable || data.ours === null || data.theirs === null) choice.add(new Option(t('解决方式'), ''))
        if (editable) choice.add(new Option(t('手动编辑合并结果'), 'edit'))
        for (const [key, name] of [['ours', ours], ['theirs', theirs]]) {
          choice.add(new Option(t('采用整份：{0}', name) + (data[key] === null ? ' · ' + t('删除') : ''), key))
        }
        if (editable && conflictDrafts.has(draft)) choice.value = 'edit'
        body.replaceChildren(choice, grid, base, note(t('手动编辑按文件保留到面板关闭。应用会替换文件并暂存。'), 'hint'))
        function update() {
          $('ok').disabled = !choice.value || (choice.value === 'edit' && hasConflictMarkers(result.value))
        }
        choice.onchange = () => {
          const editing = choice.value === 'edit'
          result.readOnly = !editing
          result.value = editing ? conflictDrafts.get(draft) ?? data.work : choice.value ? content(choice.value) : t('请选择解决方式。')
          controls.refresh(editing)
          update()
        }
        const controls = mergeControls(result, left, right, () => {
          conflictDrafts.set(draft, result.value)
          update()
        })
        leftBar.append(controls.acceptLeft)
        rightBar.append(controls.acceptRight)
        center.append(controls.navigation)
        choice.onchange()
      } catch (err) {
        if (token === seq) body.textContent = localMessage(err.message)
      }
    }
    select.onchange()
  }

  function offerSave(box, data) {
    const files = getState().files.filter(f => f.status !== '??')
    if (!files.length) return
    const input = field('saveChanges', t('智能保存本地变更'))
    input.type = 'checkbox'
    input.className = ''
    const label = el('label', 'choice')
    label.append(input, t('储藏下列已跟踪变更，完成后尝试恢复并保留储藏副本。'))
    box.append(label, fileList(files, f => api('diff', { path: f.path, layer: 'all' })))
    if (files.some(f => f.reason || ['.A', 'D.'].includes(f.status))) {
      input.disabled = true
      box.append(note(t('请先提交或收起本地变更。'), 'caution'))
    }
    input.onchange = () => {
      $('ok').disabled = !input.checked
      data.save = input.checked ? describe(files) : undefined
    }
    input.onchange()
  }

  function updateDialog(retryPush = false) {
    const s = getState()
    const mode = field('updateMode', t('更新方式'), 'select')
    for (const [key, title] of [['ff', t('快进更新')], ['merge', t('确认合并')], ['rebase', t('确认变基')]]) {
      mode.add(new Option(title, key))
    }
    const key = 'update.' + s.root
    const last = preference(key)
    if (['merge', 'rebase'].includes(last)) mode.value = last
    const remember = el('input')
    remember.type = 'checkbox'
    remember.checked = !!last
    const label = el('label', 'choice')
    label.append(remember, t('记住此仓库的更新方式'))
    const options = el('div')
    const data = { confirmed: true, strategy: 'prompt' }
    const box = page(t('更新当前分支'), t('快进更新'), () => {
      preference(key, remember.checked ? mode.value : '')
      perform('update', { ...data, mode: mode.value }, '正在更新…', retryPush)
    })
    box.append(note(s.upstream + ' → ' + s.branch, 'target'), note(t('只抓取上游远端。抓取全部远端请用「抓取」。')),
      mode, label, options)
    mode.onchange = () => {
      delete data.save
      $('ok').disabled = false
      $('ok').querySelector('span').textContent = mode.selectedOptions[0].text
      $('ok').className = mode.value === 'rebase' ? 'danger' : 'primary'
      options.replaceChildren()
      if (mode.value === 'ff') options.append(note(t('只快进，分叉时停止。保留不冲突的本地改动。')))
      else {
        options.append(note(mode.value === 'merge' ? t('能快进时直接更新，分叉时可能创建合并提交。')
          : t('变基会改写本地提交，请勿改写已共享的历史。不会自动推送。'), 'caution'))
        offerSave(options, data)
      }
    }
    mode.onchange()
  }

  async function treeDialog() {
    const box = page(t('管理工作树'), null)
    box.append(note(t('打开工作树只切换本面板，不会切换会话目录。')))
    try {
      const { trees } = await api('worktrees')
      for (const tree of trees) {
        const row = el('div', 'row')
        row.append(el('strong', 'truncate grow', tree.branch || tree.head?.slice(0, 9) || 'HEAD'))
        const open = button(t('打开'), 'folder', () => {
          $('dialog').close()
          openTree(tree.id)
        }, tree.current ? t('当前') : t('打开'))
        open.disabled = tree.current || tree.missing
        row.append(open)
        if (tree.removable && !locked()) {
          const remove = button(t('移除工作树'), 'trash', () => {
            const typed = field('confirmTree', t('输入完整路径'))
            const form = page(t('移除工作树'), t('移除工作树'), () =>
              perform('removeWorktree', { treeId: tree.id, typed: typed.value, confirmed: true }, '正在移除工作树…'), true)
            form.append(note(tree.root, 'tree-path'), note(t('将删除此工作目录，保留分支。仅允许干净的工作树。请输入完整路径确认。'), 'caution'), typed)
            typed.oninput = () => { $('ok').disabled = typed.value !== tree.root }
            typed.oninput()
          }, t('移除工作树'))
          remove.className = 'danger'
          row.append(remove)
        }
        box.append(row, note(tree.root, 'tree-path'))
      }
    } catch (err) { box.append(note(localMessage(err.message), 'danger')) }
  }

  async function recentMessages() {
    const box = page(t('最近提交信息'), null)
    const source = getState()
    const editor = $('message')
    let seq = 0
    function use(value) {
      if (source !== getState() || value.length > editor.maxLength) return
      $('dialog').close()
      editor.value = value
      editor.oninput()
      editor.focus()
    }
    try {
      const { rows } = await api('log', { limit: 20 })
      if (!rows.length) box.append(note(t('暂无提交')))
      for (const c of rows) {
        const node = button(c.subject || c.hash, null, async () => {
          const token = ++seq
          try {
            const { message } = await api('detail', { hash: c.hash })
            if (token !== seq || !box.isConnected || !$('dialog').open) return
            if (getState() !== source) return box.append(note(t('仓库或文件已变化，请刷新后重新确认。'), 'caution'))
            const draft = editor.value
            if (!draft && message.length <= editor.maxLength) return use(message)
            const review = page(t('复用提交信息'), t('替换草稿'), () => use(message))
            const combined = draft + '\n\n' + message
            const append = action('appendMessage', t('追加到草稿'), () => use(combined), 'plus')
            append.disabled = combined.length > editor.maxLength
            $('ok').disabled = message.length > editor.maxLength
            review.append(note(t('当前草稿')), el('pre', 'scope scroll', draft),
              note(t('最近提交信息')), el('pre', 'scope scroll', message), append)
            if (append.disabled) review.append(note(t('提交信息不能超过 10,000 个字符。'), 'caution'))
          } catch (err) { box.append(note(localMessage(err.message), 'danger')) }
        }, c.subject)
        node.className = 'message-entry'
        box.append(node)
      }
    } catch (err) { box.append(note(localMessage(err.message), 'danger')) }
  }

  async function compareCommits([from, to]) {
    const box = page(t('比较提交'), null)
    floating()
    try {
      const result = await api('compare', { from: from.hash, to: to.hash })
      box.append(rangeView(result))
    } catch (err) { box.append(note(localMessage(err.message), 'danger')) }
  }

  async function pickCommits(commits, cached) {
    const s = getState()
    if (locked() || !s.branch || !s.head || !commits.length || commits.length > 50) return
    const hashes = commits.map(c => c.hash)
    const batch = hashes.length > 1
    const data = batch ? { hashes, confirmed: true } : { hash: hashes[0], confirmed: true }
    const box = page('Cherry-pick', t('挑选提交 · Cherry-pick'), () =>
      perform(batch ? 'cherryPickMany' : 'cherryPick', data, '正在应用变更…'))
    $('ok').disabled = true
    box.append(note(s.root), note(t('目标分支') + ' · ' + s.branch + ' · ' + s.head.slice(0, 9), 'target'),
      note(batch ? t('按以下顺序逐个提交，合并提交以第一父提交为准。遇错停止，已完成的提交不会撤销。')
        : t('将此变更应用到当前分支并创建提交。'), 'caution'))
    const dirty = s.files.some(f => !f.system || f.status !== '??')
    if (dirty) box.append(note(t('请先提交或收起本地变更。'), 'danger'))
    const lists = commits.map((c, i) => {
      const label = (batch ? (i + 1) + '. ' : '') + c.hash.slice(0, 12) + ' · ' + c.subject
      const pending = el('div', 'hint')
      box.append(note(label, 'target'))
      if (c.parents.length > 1) box.append(note(t('与第一父提交比较')))
      box.append(pending)
      return pending
    })
    let hasEmpty = false
    for (const [i, hash] of hashes.entries()) {
      lists[i].textContent = t('正在加载…')
      try {
        const detail = cached?.range?.[1] === hash ? cached : await api('detail', { hash })
        if (!box.isConnected || !$('dialog').open) return
        if (s !== getState()) throw new Error(t('仓库或文件已变化，请刷新后重新确认。'))
        if (detail.files.length) lists[i].replaceWith(fileList(detail.files, f => api('diff', { hash, path: f.path })))
        else {
          hasEmpty = true
          lists[i].replaceWith(note(t('此提交没有文件变化'), 'caution'))
        }
      } catch (err) {
        lists[i].replaceWith(note(localMessage(err.message), 'danger'))
        return
      }
    }
    $('ok').disabled = dirty || hasEmpty || locked()
  }

  $('trees').onclick = treeDialog
  $('recentMessages').onclick = recentMessages
  $('commitIndex').onclick = () => review(false, 'commitIndex')
  return { review, originalFiles, undoCommit, revertCommit, createTag, resetSoft, pushDialog, compareBranch, compareWorktree, branchDialog, manageBranch, historyActions,
    attachDiff, stagingLayer, lineTools, stagedFiles, warning, showPush, rememberPush, resumePush, updateDialog, compareCommits, pickCommits }
}
