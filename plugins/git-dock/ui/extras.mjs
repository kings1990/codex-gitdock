import { el, button } from './view.mjs'
import { t, localMessage } from './i18n.mjs'

export function preference(key, value) {
  try {
    const storage = window.localStorage
    const id = 'git-dock.' + key
    if (value === undefined) return storage.getItem(id)
    if (value) storage.setItem(id, value)
    else storage.removeItem(id)
  } catch { return null }
}

export function installSplitters() {
  for (const aside of document.querySelectorAll('main > aside')) {
    const main = aside.parentElement
    const key = 'sidebar.' + main.id
    const log = main.id === 'log'
    const min = main.id === 'work' ? 260 : 210
    const viewerMin = log ? 480 : 380
    const handle = el('div', 'splitter')
    aside.id = main.id + 'Sidebar'
    handle.tabIndex = 0
    handle.dataset.hint = '拖动或用左右方向键调整侧栏宽度，双击恢复默认'
    handle.setAttribute('role', 'separator')
    handle.setAttribute('aria-orientation', 'vertical')
    handle.setAttribute('aria-controls', aside.id)
    handle.setAttribute('aria-valuemin', min)
    aside.after(handle)

    let preferred = Number(preference(key)) || 0
    let width, max, drag
    const clamp = value => Math.max(min, Math.min(max, Math.round(value)))
    function size(value) {
      width = clamp(value)
      main.style.setProperty('--sidebar-width', width + 'px')
      handle.setAttribute('aria-valuenow', width)
    }
    function fit() {
      const available = main.clientWidth || window.innerWidth
      max = Math.max(min, Math.min(Math.floor(available * 0.6), available - viewerMin - 1))
      handle.setAttribute('aria-valuemax', max)
      const auto = log ? Math.min(340, Math.max(220, available * 0.2)) : Math.min(480, Math.max(320, available * 0.3))
      size(preferred || auto)
    }
    function save(value) {
      preferred = value
      preference(key, value || '')
      fit()
    }
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || drag) return
      handle.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, x: e.clientX, width }
      handle.classList.add('dragging')
    })
    handle.addEventListener('pointermove', e => {
      if (drag && drag.id === e.pointerId) size(drag.width + e.clientX - drag.x)
    })
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return
      const changed = width !== drag.width
      drag = null
      handle.classList.remove('dragging')
      if (e.type === 'pointerup' && changed) save(width)
      else fit()
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, finish)
    handle.ondblclick = () => save(0)
    handle.onkeydown = e => {
      if (e.key === 'Enter') save(0)
      else {
        const next = { ArrowLeft: width - 12, ArrowRight: width + 12, Home: min, End: max }[e.key]
        if (next === undefined) return
        save(clamp(next))
      }
      e.preventDefault()
    }
    window.addEventListener('resize', fit)
    fit()
  }
  const details = document.getElementById('historyBody')
  const handle = document.getElementById('detailResize')
  let height = Number(preference('history.height')) || 45
  function resize(value, save = false) {
    height = Math.min(80, Math.max(25, value))
    details.style.setProperty('--detail-height', height + '%')
    handle.setAttribute('aria-valuenow', height)
    if (save) preference('history.height', height)
  }
  handle.setAttribute('aria-valuemin', '25')
  handle.setAttribute('aria-valuemax', '80')
  resize(height)
  handle.onpointerdown = event => {
    if (event.button !== 0) return
    const start = height
    const size = details.clientHeight || 1
    handle.setPointerCapture(event.pointerId)
    handle.onpointermove = e => resize(start + Math.round((event.clientY - e.clientY) * 100 / size))
    handle.onlostpointercapture = () => {
      handle.onpointermove = null
      resize(height, true)
    }
  }
  handle.ondblclick = () => resize(45, true)
  handle.onkeydown = event => {
    const value = { ArrowUp: height + 5, ArrowDown: height - 5, Home: 25, End: 80, Enter: 45 }[event.key]
    if (!Number.isFinite(value)) return
    event.preventDefault()
    resize(value, true)
  }
}

export function windowRows(box, count, heightOrOffsets, render, top, after) {
  box.onscroll = null
  box.resizeObserver?.disconnect()
  const fixed = typeof heightOrOffsets === 'number'
  const offset = i => fixed ? i * heightOrOffsets : heightOrOffsets[i]
  function rowAt(y) {
    if (fixed) return Math.floor(y / heightOrOffsets)
    let lo = 0, hi = count
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (offset(mid) <= y) lo = mid
      else hi = mid
    }
    return lo
  }
  let start = -1, end = -1
  function paint() {
    const first = Math.max(0, Math.min(count - 1, rowAt(top)) - 12)
    const last = Math.min(count, rowAt(top + (box.clientHeight || 650)) + 19)
    if (first === start && last === end) return
    start = first
    end = last
    const pad = size => {
      const node = el('div')
      node.style.height = size + 'px'
      return node
    }
    const fragment = document.createDocumentFragment()
    fragment.append(pad(offset(start)))
    for (let i = start; i < end; i++) render(fragment, i)
    fragment.append(pad(offset(count) - offset(end)))
    const active = document.activeElement
    const focus = box.contains(active) && active.closest('.file-row') && active.getAttribute('aria-label')
    box.replaceChildren(fragment)
    after?.()
    if (focus) {
      const replacement = [...box.querySelectorAll('.file-row [aria-label]')].find(node => node.getAttribute('aria-label') === focus)
      replacement?.focus({ preventScroll: true })
    }
  }
  top = Math.min(top, Math.max(0, offset(count) - box.clientHeight))
  paint()
  box.scrollTop = top
  box.onscroll = () => { top = box.scrollTop; paint() }
  if (window.ResizeObserver) {
    box.resizeObserver = new window.ResizeObserver(box.onscroll)
    box.resizeObserver.observe(box)
  }
}

export function createActivity({ request, modal, notify }) {
  const $ = id => document.getElementById(id)
  const history = []
  let serial = 0, view, current
  function show(task) {
    current = task
    const item = current?.item
    const active = item && !item.end
    const stop = $('stopJob')
    stop.hidden = !active || !item.info?.cancellable
    stop.onclick = stop.hidden ? null : () => cancel(item)
    $('phase').textContent = active ? item.phase || '' : ''
  }
  function update() {
    show(current)
    if (!view?.isConnected || !$('dialog').open) return
    const scroll = view.scrollTop
    const expanded = new Set([...view.querySelectorAll('details[open]')].map(d => d.id))
    view.replaceChildren()
    for (const item of history) {
      const details = el('details')
      details.id = item.job
      details.open = expanded.has(item.job)
      const duration = ((item.end || Date.now()) - item.start) / 1000
      const label = item.name + ' · ' + t(item.status, item.destination) + ' · ' + duration.toFixed(1) + 's'
      const summary = el('summary', '', label)
      details.append(summary)
      if (!item.end && item.info?.cancellable) details.append(button(t('取消'), 'close', () => cancel(item), t('取消')))
      for (const cmd of item.info?.commands || []) {
        const entry = cmd.ms === undefined ? '…' : cmd.ms + 'ms · ' + cmd.code
        details.append(el('code', 'command', 'git ' + cmd.verb + '  ' + entry))
      }
      if (item.result) details.append(el('pre', item.error ? 'caution' : 'hint', localMessage(item.result)))
      view.append(details)
    }
    view.scrollTop = scroll
  }
  async function cancel(item) {
    try {
      const info = await request('cancel', { repoId: item.repoId, job: item.job })
      if (!info.cancelled) notify('已进入写入阶段，不能取消。')
      item.info = info
      update()
    } catch (err) { notify(err.message, true) }
  }
  async function run(task, op, data) {
    const { source, start, status, destination } = task
    const job = 'job-' + start + '-' + ++serial
    const repoId = source.repoId
    const item = { job, repoId, name: source.name, start, status, destination }
    task.item = item
    history.unshift(item)
    if (history.length > 40) history.pop()
    update()
    let checking = false
    async function poll() {
      if (checking) return
      checking = true
      try {
        const info = await request('job', { repoId, job })
        if (item.end && !info.ended) return
        item.info = info
        const verb = info.commands?.at(-1)?.verb
        if (verb) item.phase = 'git ' + verb
        update()
      } catch {} finally { checking = false }
    }
    const timer = window.setInterval(poll, 600)
    try {
      const result = await request(op, { ...data, revision: source.revision, repoId, job })
      item.result = result.notice || (result.conflicts ? t('查看变更') : t('完成'))
      item.error = !!result.warning
      return result
    } catch (err) {
      item.error = true
      item.result = err.message
      throw err
    } finally {
      window.clearInterval(timer)
      item.end = Date.now()
      update()
      poll()
    }
  }
  $('activity').onclick = () => {
    const box = modal(t('任务与 Git 命令'), t('关闭'), null)
    $('ok').hidden = true
    view = el('div', 'activity-list scroll')
    box.append(el('p', 'hint', t('仅显示本面板最近 40 项任务，命令参数已隐藏。')), view,
      el('p', 'hint', t('快捷键：Ctrl/⌘ + K 提交区，Shift + Ctrl/⌘ + K 推送，Ctrl/⌘ + T 更新，Alt + 9 日志，Alt + B 分支。')))
    update()
    if (view.firstElementChild) view.firstElementChild.open = true
  }
  return { run, show }
}

export function conflictBlocks(text) {
  const blocks = []
  const pattern = /^(<{7,})[^\n]*\n([\s\S]*?)^={7,}[ \t]*\n([\s\S]*?)^>{7,}[^\n]*(?:\n|$)/gm
  for (const m of text.matchAll(pattern)) {
    const left = m[2].split(/^\|{7,}[^\n]*\n/m)[0]
    blocks.push({ start: m.index, end: m.index + m[0].length, left, right: m[3] })
  }
  return blocks
}

export function mergeControls(result, ours, theirs, save) {
  const box = el('div', 'merge-tools')
  const count = el('span', 'hint')
  const preview = el('pre', 'merge-preview scroll')
  let index = 0, blocks
  function action(id, label, run) {
    const node = button(label, null, run, label)
    node.id = id
    box.append(node)
    return node
  }
  function move(step) {
    index = (index + step + blocks.length) % blocks.length
    render()
    const { start, end } = blocks[index]
    result.focus()
    result.setSelectionRange(start, end)
    result.scrollTop = result.value.slice(0, start).split('\n').length * 20 - 50
  }
  function accept(side) {
    const block = blocks[index]
    result.setRangeText(block[side], block.start, block.end, 'end')
    result.oninput()
    if (blocks.length) move(0)
  }
  action('previousBlock', t('上一处'), () => move(-1))
  box.append(count)
  action('nextBlock', t('下一处'), () => move(1))
  action('acceptLeft', t('接受：{0}', ours), () => accept('left'))
  action('acceptRight', t('接受：{0}', theirs), () => accept('right'))
  box.append(preview)
  function render() {
    blocks = conflictBlocks(result.value)
    index = Math.max(0, Math.min(index, blocks.length - 1))
    count.textContent = blocks.length ? index + 1 + ' / ' + blocks.length : t('没有剩余冲突块')
    for (const node of box.querySelectorAll('button')) node.disabled = !blocks.length
    preview.hidden = !blocks.length
    const block = blocks[index]
    if (block) preview.replaceChildren(el('span', 'negative', block.left), el('span', 'positive', block.right))
  }
  result.oninput = () => { save(); render() }
  result.onclick = () => {
    const i = blocks.findIndex(b => b.start <= result.selectionStart && result.selectionStart < b.end)
    if (i >= 0) { index = i; render() }
  }
  render()
  return box
}
