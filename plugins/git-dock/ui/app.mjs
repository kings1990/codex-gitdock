import { el, icon, button, toolButton, setTip, installTips, createMenu, empty, displayPath, absolutePath, fileCaption, fileGroups, bindListKeys, createReviewTree, fileIcon, fileBadge, parsePatch, codeView, bindChangeChecks, createDiffSearch, layout, graphSvg } from './view.mjs'
import { t, time, localMessage, initLanguage } from './i18n.mjs'
import { connect } from './bridge.mjs'
import { createUpdates } from './updates.mjs'
import { installSettings } from './settings.mjs'
import { createOrganizer } from './organizer.mjs'
import { renderRefTree, createBranchMenu, checkoutTarget } from './branches.mjs'
import { createTools } from './tools.mjs'
import { bindEditLines, createFileEditor } from './editor.mjs'
import { createActivity, installSplitters, windowRows } from './extras.mjs'
import { installPreferences, preference } from './preferences.mjs'

const $ = id => document.getElementById(id)
let startChoices, startError, suspended, notice
for (const i of document.querySelectorAll('[data-icon]')) i.replaceWith(icon(i.dataset.icon))

let state, loading, mode = 'work', selected = new Map(), current = ''
let syncTreeChecks, syncDiffChecks
let hadSelection = false
let ignored, ignoredSeq = 0
let workFiles = [], fileCounts, moveWorkFile, refreshBranchPicker
let visibleCommits = new Set()
const logAuthors = new Set()
const narrow = window.matchMedia?.('(max-width: 599px)')
const compactHistory = window.matchMedia?.('(max-width: 899px)')
let preferencesReady = false, wrap, sync, split, showDetail
let toastTimer, limit = 150, logRef = 'HEAD'
let commits = [], more = false, activeCommit, activeDetail, activePath
let logSeq = 0, detailSeq = 0, logPath
const fileMenu = createMenu($('fileMenu'))
const commitMenu = createMenu($('commitMenu'))
const branchMenu = createBranchMenu($('branchMenu'), $('dialog'), () => state, runBranchAction, () => writeLocked())
const picked = new Map()
let pickAnchor
let searchTimer, virtualGroups
const diffSeq = new Map()
const diffViews = new WeakMap()
const defaultLogRef = () => preference('log.ref') || 'HEAD'
const dialogOpen = () => !!document.querySelector('dialog[open]')
const tasks = new Map()
const previews = new Set()
const pendingConflicts = new Map()
let elapsedTimer, editor, amendment
const pendingWrite = () => !!loading || tasks.has(state.repoId)
const writeLocked = () => !!state.blocked || pendingWrite() || !!editor?.dirty
const drafts = new Map()
const retries = new Map()
const draftKey = s => JSON.stringify([s.root, s.branch || s.head])
const failedReview = op => retries.get(draftKey(state))?.get(op)
const normalFolds = new Set(), filterFolds = new Set()
let folded = normalFolds
const logExpanded = new Map()
const selectedFiles = () => workFiles.filter(f => selected.has(f.path)).map(f => {
  const { partial } = selected.get(f.path)
  return partial ? { ...f, partial } : f
})
const matchesFilter = path => match(path, $('filter').value)
const hiddenCount = () => $('filter').value ? [...selected.keys()].filter(path => !matchesFilter(path)).length : 0
const visibleSelection = () => selectedFiles().filter(file => matchesFilter(file.path))
const organizer = createOrganizer({ api, perform, modal, getState: () => state, visibleSelection, hiddenCount, setWriteAccess })
const activity = createActivity({ request: (...args) => request(...args), modal, notify })
const workbench = createTools({ api, perform, modal, getState: () => state, selectedFiles, matchesFilter, failedReview, setWriteAccess,
  draftKey, run: runPreview, locked: writeLocked, openTree: treeId => refresh({ treeId }) })

async function runPreview(source, op, data, status) {
  const task = { source, status, start: Date.now() }
  previews.add(task)
  renderStatus()
  try {
    return await activity.run(task, op, data)
  } finally {
    previews.delete(task)
    renderStatus()
  }
}
const match = (value, query) => value.toLowerCase().includes(query.trim().toLowerCase())
const pressed = (node, b) => node.setAttribute('aria-pressed', String(b))

function api(op, data = {}) {
  return request(op, { repoId: state?.repoId ?? 0, ...data })
}

function notify(message, error = false, prefix = '') {
  window.clearTimeout(toastTimer)
  $('toast').classList.toggle('error', error)
  $('copyError').hidden = !error
  $('retryLoad').hidden = true
  if (error) setTip($('copyError'), t('复制错误'))
  const lines = Array.isArray(message) ? message.filter(Boolean) : [message]
  notice = () => prefix + lines.map(localMessage).join('\n')
  $('toast').firstElementChild.textContent = notice()
  $('toast').hidden = false
  if (!error) toastTimer = window.setTimeout(() => { $('toast').hidden = true }, 4500)
}

$('toast').lastElementChild.onclick = () => { $('toast').hidden = true }
$('retryLoad').onclick = () => {
  if (pendingWrite()) return
  $('toast').hidden = true
  refresh()
}

async function writeClipboard(text) {
  try {
    if ((await request('copyText', { text })).copied) return true
  } catch {}
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch { return false }
}

$('copyError').onclick = async () => {
  const message = $('toast').firstElementChild
  const text = message.textContent
  const copied = await writeClipboard(text)
  if ($('toast').hidden || message.textContent !== text) return
  if (copied) setTip($('copyError'), t('已复制'))
  else {
    const range = document.createRange()
    range.selectNodeContents(message)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
  }
}

async function copyText(text) {
  if (await writeClipboard(text)) return notify('已复制')
  notify('剪贴板不可用，请手动复制', true)
  $('copyError').hidden = true
  const field = el('textarea')
  field.readOnly = true
  field.value = text
  field.setAttribute('aria-label', t('剪贴板不可用，请手动复制'))
  $('toast').firstElementChild.append(field)
  field.focus()
  field.select()
}

function copy(title, text) {
  return toolButton(title, 'copy', () => copyText(text))
}

function setWriteAccess(node, allowed = true) {
  if (allowed) node.dataset.write = ''
  node.disabled = !allowed || writeLocked()
}

function showComposer(open) {
  $('commitFields').hidden = !open
  $('toggleComposer').setAttribute('aria-expanded', String(open))
}

function leaveAmend() {
  if (!amendment) return
  $('message').value = amendment.draft
  $('amendQuick').checked = false
  $('amendInfo').querySelector('details').open = false
  $('amendFiles').replaceChildren()
  amendment = null
}

async function startAmend() {
  if (writeLocked() || !state.head || !state.branch) return
  if (mode !== 'work') tab('work')
  showComposer(true)
  if (amendment) return $('message').focus()
  const current = { head: state.head, draft: $('message').value }
  amendment = current
  $('amendQuick').checked = true
  $('message').value = ''
  controls()
  try {
    const detail = await api('detail', { hash: current.head })
    if (amendment !== current) return
    current.detail = detail
    showAmendFiles()
    const retry = failedReview('amend')
    $('message').value = retry?.head === current.head ? retry.message : detail.message
    if (document.activeElement === $('amendQuick')) $('message').focus()
  } catch (err) {
    if (amendment !== current) return
    leaveAmend()
    notify(err.message, true)
  }
  controls()
}

function showAmendFiles() {
  if ($('amendInfo').querySelector('details').open && amendment?.detail && !$('amendFiles').firstChild) {
    $('amendFiles').append(workbench.originalFiles(amendment.head, amendment.detail))
  }
}
$('amendInfo').querySelector('details').ontoggle = showAmendFiles

let generation

const sameSelection = files => files.length === selected.size && files.every(f => selected.get(f.path) === f)

function generationControls(locked, hidden) {
  if (generation && (amendment || state.blocked || generation.revision !== state.revision || !sameSelection(generation.files))) {
    generation = null
  }
  const pending = !!generation && !generation.message
  const generate = $('generateMessage')
  generate.disabled = locked || pending || !!amendment || !selected.size
  generate.setAttribute('aria-busy', String(pending))
  $('generationStatus').textContent = pending ? t('生成中…') : ''
  const scope = amendment ? t('仅支持生成新提交的说明') : !selected.size ? t('请先勾选文件') :
    t('发送勾选的 {0} 个文件的路径和差异给 Codex', selected.size) + (hidden ? ' · ' + t('包含筛选隐藏的 {0} 个文件', hidden) : '')
  setTip(generate, pending ? t('正在用 Codex 生成提交信息…') : t('用 Codex 生成提交信息') + ' · ' + scope)
  $('messageSuggestion').hidden = !generation?.message
  $('applySuggestion').disabled = locked
}

function applySuggestion() {
  $('message').value = generation.message
  generation = null
  $('message').oninput()
}

$('applySuggestion').onclick = () => {
  applySuggestion()
  $('message').focus()
}
$('dismissSuggestion').onclick = () => {
  generation = null
  controls()
}
$('generateMessage').onclick = async () => {
  if ($('generateMessage').disabled) return
  const task = { files: [...selected.values()], revision: state.revision }
  generation = task
  controls()
  try {
    const result = await api('generateCommitMessage', { ...task, confirmed: true, locale: document.documentElement.lang })
    if (generation !== task) return
    task.message = result.message
    if (!$('message').value && !task.edited && !writeLocked()) applySuggestion()
    else $('suggestedMessage').textContent = task.message
  } catch (err) {
    if (generation !== task) return
    generation = null
    notify(err.message, true)
  } finally {
    controls()
  }
}

function controls() {
  if (!state) return
  const locked = writeLocked()
  $('refresh').disabled = pendingWrite()
  const canSync = !locked && state.remotes.length && state.branch
  $('branch').disabled = $('activity').disabled = $('trees').disabled = false
  $('amendQuick').disabled = locked || !state.head || !state.branch
  const amending = !!amendment
  const loadingMessage = amending && !amendment.detail
  $('message').readOnly = loadingMessage
  $('recentMessages').disabled = !state.head || loadingMessage
  $('amendInfo').hidden = !amending
  if (amending) {
    const summary = $('amendInfo').querySelector('summary')
    summary.textContent = loadingMessage ? t('正在加载…') :
      t('将改写 {0} · 原提交含 {1} 个文件', amendment.head.slice(0, 9), amendment.detail.files.length)
    $('amendScope').textContent = selected.size ? t('仅补入勾选的改动。已共享的提交请使用 Revert。') : t('未勾选文件，仅修改提交信息。')
  }
  $('toggleComposer').querySelector('strong').textContent = amending ? 'Amend' : t('提交')
  $('commit').querySelector('.caption').textContent = amending ? t('确认修订') : t('提交')
  $('both').querySelector('.caption').textContent = amending ? t('修订并推送') : t('提交并推送')
  updatePicked()
  $('fetch').disabled = locked || !state.remotes.length
  $('update').disabled = !canSync || !state.remote || !state.upstream
  $('push').disabled = !canSync || !state.head
  $('newBranch').disabled = locked || !state.head
  $('newList').disabled = locked
  $('commitIndex').disabled = locked || amending || !fileCounts.staged
  const hidden = hiddenCount()
  generationControls(locked, hidden)
  const visible = selected.size - hidden
  const parts = [...selected.values()].filter(f => f.partial)
  const visibleParts = parts.some(f => matchesFilter(f.path))
  for (const id of ['moveFiles', 'shelve', 'stash', 'rollback']) {
    const node = $(id)
    const needsWhole = visibleParts && id !== 'moveFiles'
    node.disabled = locked || !visible || needsWhole
    const reason = locked ? t('当前仓库暂不可写') : !visible ? t('请先勾选可见文件') :
      needsWhole ? t('此操作需要选择完整文件') : t('仅操作匹配的 {0} 个勾选文件', visible)
    setTip(node, t(node.dataset.hint) + ' · ' + reason)
  }
  const hasSelection = selected.size > 0
  const hasMessage = !!$('message').value.trim()
  if (hasSelection !== hadSelection) {
    showComposer(amending || hasSelection || (hasMessage && document.activeElement === $('message')))
    hadSelection = hasSelection
  }
  $('draft').hidden = !hasMessage || amending
  const reason = editor?.dirty ? t('请先保存或放弃代码修改。') : locked ? t('当前仓库暂不可写') :
    loadingMessage ? t('正在加载…') : !amending && !hasSelection ? t('请先勾选文件') :
    !hasMessage ? t('请填写提交信息') : $('message').value.length > $('message').maxLength ? t('提交信息不能超过 10,000 个字符。') : ''
  $('commit').disabled = !!reason
  $('both').disabled = $('commit').disabled || !canSync
  const shortcut = navigator.platform.includes('Mac') ? '⌘ Enter' : 'Ctrl Enter'
  setTip($('commit'), (amending ? t('确认修订') : t('提交勾选的文件')) + ' · ' + shortcut + (reason ? ' · ' + reason : ''))
  const syncReason = !state.remotes.length ? t('未配置远端') : !state.branch ? t('分离的 HEAD') : ''
  for (const id of ['fetch', 'update', 'push', 'both']) {
    const node = $(id)
    const why = (id === 'both' && reason) || (locked && t('当前仓库暂不可写')) || syncReason ||
      (id === 'update' && t('未跟踪远端分支')) || t('请先完成首次提交')
    const tip = amending && id === 'both' ? t('修订并推送') : t(node.dataset.hint)
    if (id !== 'push' || node.disabled) setTip(node, tip + (node.disabled ? ' · ' + why : ''))
  }
  const { eligible, mixed, readOnly } = fileCounts
  const counts = [t('已选 {0} / {1}', selected.size, eligible)]
  if (parts.length) counts.push(t('部分选择 {0}', parts.length))
  if (mixed) counts.push(t('混合 {0}', mixed))
  if (readOnly) counts.push(t('只读 {0}', readOnly))
  if (hidden) counts.push(t('筛选隐藏 {0}', hidden))
  workbench.showPush()
  $('count').textContent = counts.join(' · ')
}

function emptyStatus() {
  return state.files.length ? t('没有待提交的变更') : t('工作区干净')
}

function renderStatus() {
  window.clearInterval(elapsedTimer)
  const pending = [...tasks.values(), ...previews]
  const task = pending.find(item => item.source.repoId === state.repoId) || pending[0]
  activity.show(task)
  document.body.classList.toggle('running', !!task)
  $('elapsed').hidden = !task
  const status = $('status')
  const label = task => task.source.name + ' · ' + t(task.status, task.destination)
  status.title = pending.map(label).join('\n')
  if (!task) {
    status.textContent = loading ? t(loading.status) : workFiles.length ? t('{0} 个文件有变更', workFiles.length) : emptyStatus()
    return
  }
  status.textContent = label(task)
  function tick() {
    const seconds = Math.floor((Date.now() - task.start) / 1000)
    $('elapsed').textContent = seconds + 's' + (pending.length > 1 ? '  +' + (pending.length - 1) : '')
  }
  tick()
  elapsedTimer = window.setInterval(tick, 1000)
}

function renderState(previous, savedLayer) {
  const s = state
  document.title = [s.name, s.branch || s.head.slice(0, 8), s.root, 'GitDock'].join(' · ')
  $('repo').textContent = s.name
  const picker = $('repository')
  picker.hidden = s.repositories.length === 1
  $('repo').hidden = !picker.hidden
  picker.replaceChildren(...s.repositories.map(({ id, name, root }) => {
    const duplicate = s.repositories.some(r => r.id !== id && r.name === name)
    const option = new Option(duplicate ? root : name, String(id))
    option.title = root
    return option
  }))
  picker.value = String(s.repoId)
  $('project').title = s.root
  $('branch').querySelector('span').textContent = s.branch || 'HEAD ' + s.head.slice(0, 7)
  setTip($('branch'), t('分支与标签') + ' · ' + (s.branch || t('分离的 HEAD')))
  $('sync').textContent = !s.upstream ? '' : s.gone ? t('上游缺失') : s.ahead === null ? t('未知') : '↑ ' + s.ahead + '   ↓ ' + s.behind
  $('sync').title = t('本地领先 / 落后上游 · 以最近一次抓取为准')
  $('branchSync').textContent = $('sync').textContent
  $('branchSync').title = $('sync').title
  readIgnored()
  renderChanges(previous, savedLayer)
  const total = workFiles.length
  $('total').textContent = total
  $('total').hidden = $('workDot').hidden = !total
  const workTab = $('workTab')
  setTip(workTab, total ? t('提交') + ' · ' + t('{0} 个文件有未提交的变更', total) : t(workTab.dataset.hint))
  if (mode === 'log') renderRefs()
}

function renderChanges(previous, savedLayer) {
  if (editor) {
    updateTaskControls()
    renderTree()
    return
  }
  const before = previous?.files.find(f => f.path === current)
  workFiles = state.files.filter(f => !f.system || f.status !== '??')
  const file = workFiles.find(f => f.path === current && matchesFilter(f.path)) || workFiles.find(f => matchesFilter(f.path))
  current = file?.path || ''
  const eligible = workFiles.filter(f => !f.reason).length
  const mixed = workFiles.filter(f => f.mixed && !f.system).length
  const readOnly = workFiles.length - eligible - mixed
  const staged = workbench.stagedFiles().length
  fileCounts = { eligible, mixed, readOnly, staged }
  $('commitIndex').hidden = !staged
  $('stagedCount').textContent = staged || ''
  setTip($('commitIndex'), t('提交暂存版本') + ' · ' + t('{0} 个文件', staged))
  updateTaskControls()
  renderTree()
  const viewer = $('workDiff')
  if (!file) {
    diffSeq.delete(viewer)
    syncDiffChecks = null
    viewer.classList.remove('maximized')
    if (workFiles.length) empty(viewer, t('没有匹配的文件'), t('清除文件筛选'), 'search')
    else empty(viewer, emptyStatus(), t('切换到日志查看历史提交'), 'check')
  } else if (!before || before.path !== current || file.stamp !== before.stamp || file.reason !== before.reason ||
      previous.head !== state.head || !viewer.querySelector('.diff-modes')) {
    loadDiff(viewer, current, null, null, file.dual ? savedLayer : undefined)
  }
}

function saveDraft(s, value) {
  preference('draft', value, s)
}

function readDraft(s) {
  return preference('draft', undefined, s) || ''
}

function restoreWorkspace(next) {
  picked.clear()
  pickAnchor = null
  logAuthors.clear()
  visibleCommits.clear()
  $('log').classList.remove('detail-only')
  for (const viewer of document.querySelectorAll('.viewer.maximized')) viewer.classList.remove('maximized')
  window.clearTimeout(searchTimer)
  $('timeline').onscroll = null
  $('timeline').resizeObserver?.disconnect()
  drafts.set(draftKey(state), {
    message: $('message').value, revision: state.revision, current,
    selection: new Map(selected)
  })
  const draft = drafts.get(draftKey(next))
  $('message').value = draft?.message ?? readDraft(next)
  current = draft?.current ?? ''
  selected = new Map()
  if (draft?.revision === next.revision) {
    for (const f of next.files) {
      const saved = draft.selection.get(f.path)
      if (!f.reason && saved && saved.stamp === f.stamp) selected.set(f.path, saved)
    }
  }
  showComposer(selected.size > 0)
  if (draft && draft.selection.size > selected.size) notify('有变更的文件已取消勾选，请重新确认')
  logSeq++
  detailSeq++
  diffSeq.clear()
  filterFolds.clear()
  logExpanded.clear()
  activeCommit = activeDetail = null
  activePath = ''
  logRef = defaultLogRef()
  logPath = undefined
  limit = 150
  commits = []
  more = false
  $('inspect').hidden = true
  restoreHistoryPreview()
  for (const id of ['filter', 'findRef', 'findCommit', 'period', 'author']) $(id).value = ''
  for (const id of ['timeline', 'meta', 'historyFiles', 'historyDiff']) $(id).replaceChildren()
  $('tree').scrollTop = $('refs').scrollTop = 0
}

function showStart(choices = [], disconnected = false) {
  if (state) {
    tab('work', false)
    diffSeq.clear()
    ignoredSeq++
    if ($('dialog').open) $('dialog').close()
    leaveAmend()
    suspended = state
    generation = null
    state = null
    $('trees').disabled = $('activity').disabled = true
    $('sync').textContent = ''
    $('warning').hidden = $('toast').hidden = true
  }
  startChoices = choices
  $('reconnect').hidden = !disconnected
  document.querySelector('header').hidden = $('work').hidden = true
  $('start').hidden = false
  if (disconnected) {
    $('startTitle').textContent = t('面板连接已断开')
    $('startHint').textContent = t('请重新连接。如果仍然失败，请在当前对话中重新打开 GitDock。')
  } else {
    $('startTitle').textContent = choices.length ? t('选择仓库') : t('未连接到 Git 仓库')
    $('startHint').textContent = choices.length
      ? t('Codex 没有指定当前仓库。请核对路径，选择要在此标签页中打开的仓库。')
      : t('请进入本地 Git 项目会话，再从右上角的侧面板打开 GitDock。')
  }
  $('choices').replaceChildren(...choices.map(({ id, name, root }) => {
    const item = button(t('打开 {0}', root), 'folder', () => refresh({ choice: id }))
    const label = el('span', 'grow')
    label.append(el('strong', '', name), el('small', '', root))
    item.className = 'outline'
    item.append(label, icon('right'))
    return item
  }))
  $('status').textContent = choices.length ? t('请选择仓库') : t('未连接')
}

function applyState(next, task) {
  const previous = state
  if (!state) {
    state = suspended
    suspended = null
    $('start').hidden = $('reconnect').hidden = true
    $('choices').replaceChildren()
    document.querySelector('header').hidden = $('work').hidden = false
  }
  if (amendment && (next.blocked || next.head !== amendment.head || draftKey(state) !== draftKey(next))) leaveAmend()
  const same = state && (task?.moveDraft || draftKey(state) === draftKey(next))
  if (!state) {
    $('message').value = readDraft(next)
    if ($('message').value) showComposer(true)
  } else if (!same) {
    restoreWorkspace(next)
  } else if (!task && state.head !== next.head) {
    selected.clear()
    logRef = defaultLogRef()
    logPath = undefined
    activeCommit = null
  } else {
    const keep = next.files.filter(f => selected.has(f.path) && !f.reason && selected.get(f.path).stamp === f.stamp)
    if (keep.length < selected.size) notify('部分文件已变化，已取消对应勾选')
    selected = new Map(keep.map(f => [f.path, selected.get(f.path)]))
  }
  if ($('dialog').classList.contains('floating') && $('dialog').open && !same) $('dialog').close()
  if (state?.root !== next.root) {
    normalFolds.clear()
    for (const id of preference('folds', undefined, next) || []) normalFolds.add(id)
  }
  state = next
  if (!['HEAD', '--all'].includes(logRef) && !state.refs.some(r => r.ref === logRef)) logRef = defaultLogRef()
  renderState(same ? previous : null, task?.savedLayer)
  if ($('dialog').open && refreshBranchPicker) {
    if (previous?.root === next.root) refreshBranchPicker()
    else $('dialog').close()
  }
  if (!previous) {
    const startup = preference('startup') || 'last'
    const initial = startup === 'last' ? preference('tab') : startup
    if (initial && initial !== mode) return tab(initial, false)
  }
  if (mode === 'log') loadLog(!!same)
  if (mode === 'shelf' || mode === 'stash') organizer.showSaved(mode, !!same)
}

function canReconnect() {
  return !editor && !loading && !tasks.size && !previews.size && !dialogOpen()
}

async function refresh({ repoId = state?.repoId ?? 0, choice, treeId, renew = false } = {}) {
  if (editor) return leaveEditor(() => refresh({ repoId, choice, treeId, renew }))
  if (loading && (loading.renew || !state || repoId === loading.repoId)) return
  const status = renew ? '正在重新连接…' : !state ? (choice === undefined ? '正在读取工作区…' : '正在打开仓库…')
    : repoId === state.repoId ? '正在刷新…' : '正在切换仓库…'
  const load = { repoId, status, renew }
  loading = load
  $('settings').disabled = true
  closeMenus()
  document.body.classList.add('busy')
  $('start').inert = $('reconnect').disabled = true
  $('startError').hidden = $('retry').hidden = true
  if (state) updateTaskControls()
  else $('status').textContent = t(status)

  // Returning during a write must not expose its temporary index as a new draft.
  let next = tasks.get(repoId)?.source, failure
  try {
    if (renew) next = await reconnect(state?.root ?? suspended?.root)
    else if (treeId) {
      next = await request('openWorktree', { repoId, treeId })
      if (tasks.has(next.repoId)) next = tasks.get(next.repoId).source
    }
    else if (!next) next = choice === undefined ? await request('state', { repoId }) : await request('select', { choice })
  } catch (err) { failure = err }
  if (loading !== load) return
  loading = null
  $('settings').disabled = !preferencesReady
  document.body.classList.remove('busy')
  $('start').inert = $('reconnect').disabled = false
  if (failure?.expired && !renew && canReconnect()) return refresh({ renew: true })
  const disconnected = failure && (renew || failure.disconnected)
  $('pluginUpdates').disabled = !!disconnected
  if (!disconnected && !translateUpdates) {
    translateUpdates = createUpdates(request, () => !!(loading || tasks.size || previews.size || editor?.dirty || state?.blocked), notify, openLink)
  }
  if (failure) {
    if (disconnected) showStart([], true)
    if (!state) {
      if ($('start').hidden) showStart()
      startError = failure.message
      $('startError').textContent = localMessage(startError)
      $('startError').hidden = false
      $('retry').hidden = !!disconnected
    } else {
      updateTaskControls()
      notify(failure.message, true)
      $('retryLoad').hidden = repoId !== state.repoId || !!treeId
    }
    if (!tasks.size && !previews.size) $('status').textContent = t('刷新失败')
    return
  }
  if (renew) pendingConflicts.clear()
  if (!preferencesReady) restoreViewPreferences(next.preferences)
  if (next.choices) return showStart(next.choices)
  applyState(next)
}

function reviewConflicts() {
  const pending = pendingConflicts.get(state.repoId)
  if (!pending || writeLocked()) return
  pendingConflicts.delete(state.repoId)
  $('warning').hidden = true
  const { op, result, ref, oid, revision } = pending
  const dest = state.refs.find(r => r.ref === ref && r.oid === oid)
  if (!dest || state.revision !== revision) return notify('仓库或文件已变化，请刷新后重新确认。', true)
  confirmConflicts(op, dest, result)
}

function updateTaskControls() {
  controls()
  for (const node of document.querySelectorAll('[data-write]')) node.disabled = writeLocked()
  const bar = $('warning')
  workbench.warning(state)
  if (state.blocked) pendingConflicts.delete(state.repoId)
  if (pendingConflicts.has(state.repoId)) {
    const review = button(t('查看变更'), 'file', reviewConflicts, t('查看变更'))
    review.id = 'reviewConflicts'
    const dismiss = toolButton(t('取消'), 'close', () => {
      pendingConflicts.delete(state.repoId)
      bar.hidden = true
    })
    bar.hidden = false
    bar.append(el('span', '', t('本地变更可能被覆盖，请确认后再继续。')), review, dismiss)
  }
  if (pendingWrite()) for (const node of bar.querySelectorAll('button')) node.disabled = true
  renderStatus()
}

function finishDraft(task, next, rename) {
  const { source, files, edited } = task
  const active = state.repoId === source.repoId
  const from = draftKey(source)
  const draft = active ? null : drafts.get(from)
  const renamed = rename && next && source.head === next.head &&
    rename.ref === 'refs/heads/' + source.branch && rename.name === next.branch
  const detachedCommit = files && next && !source.branch && !next.branch && source.head !== next.head
  if (renamed || detachedCommit) {
    task.moveDraft = true
    const to = draftKey(next)
    saveDraft(source, '')
    saveDraft(next, active ? amendment?.draft ?? $('message').value : draft?.message || '')
    drafts.delete(from)
    drafts.delete(to)
    if (draft) drafts.set(to, draft)
    if (retries.has(from)) retries.set(to, retries.get(from))
    else retries.delete(to)
    retries.delete(from)
  }
  if (!active && !draft) return
  if (draft && next && (task.moveDraft || from === draftKey(next))) draft.revision = next.revision
  if (!files) return
  const paths = active ? selected : draft.selection
  for (const file of files) paths.delete(file.path)
  if (!edited) {
    if (active) $('message').value = ''
    else draft.message = ''
    saveDraft(task.moveDraft ? next : source, '')
  }
}

function prepareCommit(task, op, data) {
  if (op === 'amend') leaveAmend()
  const retry = failedReview(op)
  const main = $('message').value
  task.edited = op === 'amend' || (retry && retry.main !== main && main !== data.message)
  if ((op === 'commit' || op === 'commitLines') && !task.edited) $('message').value = data.message
  saveDraft(task.source, $('message').value)
  task.originalMessage = task.edited && retry ? retry.main : $('message').value
  task.files = data.files
}

async function perform(op, data, status, promptPush = false) {
  if (pendingWrite() || (state.blocked && !['resolve', 'continueOperation', 'abortOperation'].includes(op))) return
  if (op === 'saveFile') editor.setSaving(true)
  else if (editor?.dirty) return notify('请先保存或放弃代码修改。', true)
  else if (editor) finishEdit()
  const source = state
  const { repoId, revision } = source
  const task = { source, start: Date.now(), status }
  if ($('dialog').open && $('dialog').classList.contains('floating')) $('dialog').close()
  if (op === 'push') {
    task.destination = data.remote + '/' + (data.target || source.target)
    workbench.rememberPush(source, { status: 'pushing', destination: task.destination })
  }
  if (['commit', 'commitIndex', 'commitLines', 'amend'].includes(op)) prepareCommit(task, op, data)
  tasks.set(repoId, task)
  pendingConflicts.delete(repoId)
  closeMenus()
  $('toast').hidden = true
  updateTaskControls()
  let result, failure, next, refreshError
  try {
    result = await activity.run(task, op, data)
  } catch (err) { failure = err }
  task.status = '正在刷新…'
  renderStatus()
  try {
    if (!failure?.expired && (op !== 'saveFile' || result)) next = await request('state', { repoId })
  } catch (err) { refreshError = err }
  tasks.delete(repoId)

  const key = draftKey(source)
  const success = result && !result.conflicts
  if (op === 'saveFile') {
    if (success) {
      task.savedLayer = data.layer
      finishEdit()
    } else editor.setSaving(false)
  }
  if (state.repoId === repoId && (op === 'cherryPickMany' || op === 'cherryPick')) {
    for (const hash of data.hashes || [data.hash]) picked.delete(hash)
    if (!picked.size) pickAnchor = null
    syncCommitSelection()
  }
  if (op === 'push') workbench.rememberPush(source, success ? { status: 'success', destination: task.destination } : {
    remote: data.remote, target: data.target, ref: data.ref, error: failure?.message,
    revision: next?.revision ?? revision, oid: data.oid ?? source.head,
    status: /rejected|non-fast-forward|fetch first|刷新/i.test(failure?.message) ? 'rejected' : 'failed'
  })
  const pushRequested = promptPush && success && !result.warning
  if (pushRequested) workbench.rememberPush(source, op === 'update'
    ? { status: 'pending', remote: source.remote, target: source.target } : { status: 'pending' })
  if (success) {
    retries.get(key)?.delete(op)
    if (!retries.get(key)?.size) retries.delete(key)
    finishDraft(task, next, op === 'renameBranch' ? data : null)
  } else if (task.files) {
    if (!retries.has(key)) retries.set(key, new Map())
    retries.get(key).set(op, {
      head: source.head, main: task.originalMessage, message: data.message,
      selection: new Map(task.files.map(f => [f.path, f]))
    })
  }
  if (result?.conflicts && next && !next.blocked) {
    const { ref, oid } = op === 'update' || op === 'pullMerge' ? result : data
    const action = op === 'update' && data.mode === 'merge' ? 'merge' : op
    pendingConflicts.set(repoId, { op: action, result, ref, oid, revision })
  }

  const active = state.repoId === repoId
  if (active && next) {
    applyState(next, success ? task : null)
  } else if (active) {
    updateTaskControls()
    if (success && task.files) renderTree()
  } else renderStatus()

  if (active && !next && $('dialog').open && refreshBranchPicker) $('dialog').close()
  const followUp = active && next && !loading && !task.interacted && !dialogOpen()
  const prefix = source.repositories.length > 1 ? source.name + ' · ' : ''
  if (result?.conflicts && next) {
    if (next.blocked) notify('仓库或文件已变化，请刷新后重新确认。', true, prefix)
    else if (followUp) reviewConflicts()
    else if (!active || loading) notify('本地变更可能被覆盖，请确认后再继续。', true, prefix)
    return
  }
  const canOpenPush = success && !result.warning && followUp && next.branch === source.branch && !$('push').disabled
  const error = op === 'saveFile' && failure?.message === '仓库或文件已变化，请刷新后重新确认。'
    ? '仓库或文件已变化，未覆盖磁盘文件。请复制需要的修改，再退出编辑并重新打开。' : failure?.message
  const recover = (failure?.expired || refreshError?.expired) && canReconnect()
  const messages = [result?.notice, result?.paths, failure?.expired && recover ? '操作未重试，请核对仓库状态。' : error,
    recover ? null : refreshError?.message]
  if (pushRequested && !canOpenPush) messages.push('请在原仓库点击「推送」继续。')
  notify(messages, !!result?.warning || !!failure || !!refreshError, prefix)
  if (recover) return refresh({ renew: true })
  if (canOpenPush) {
    const merge = op === 'merge' || (op === 'continueOperation' && source.operation === 'MERGE_HEAD')
    if (pushRequested) workbench.resumePush()
    else if (merge && next.head !== source.head && next.pushAhead > 0) workbench.pushDialog()
  }
  if (op === 'restore' && success && followUp) tab('work')
}

// Delayed confirmations must not steal focus from a new interaction.
for (const event of ['click', 'input', 'change', 'keydown']) {
  document.addEventListener(event, () => {
    const task = tasks.get(state?.repoId)
    if (task) task.interacted = true
  }, true)
}

async function readIgnored() {
  const seq = ++ignoredSeq
  ignored = null
  if (!$('showIgnored').checked) return
  try {
    const result = await api('ignored')
    if (seq !== ignoredSeq) return
    ignored = result
  } catch (err) {
    if (seq !== ignoredSeq) return
    ignored = { error: err.message }
  }
  renderTree()
}

function saveFolds() {
  if (folded === normalFolds && state) preference('folds', [...folded], state)
}

function setFolded(id, closed) {
  if (folded.has(id) === closed) return
  if (closed) folded.add(id)
  else folded.delete(id)
  saveFolds()
}

function ignoredGroup() {
  const box = el('details', 'group')
  box.open = !folded.has('ignored')
  box.dataset.foldId = 'ignored'
  const summary = el('summary')
  const paths = ignored?.paths?.filter(p => match(p, $('filter').value)) || []
  summary.append(icon('right'), t('已忽略文件'), el('small', '', paths.length + ' · ' + t('只读')))
  box.append(summary)
  if (!paths.length) box.append(el('div', 'ignored-path', localMessage(ignored?.error) || (ignored ? t('没有匹配项') : t('正在读取…'))))
  for (const path of paths) box.append(el('div', 'ignored-path', displayPath(path)))
  if (ignored?.paths && ignored.total > ignored.paths.length) box.append(el('p', 'hint', t('仅显示前 2,000 项')))
  return box
}

function closeMenus() {
  fileMenu.close()
  commitMenu.close()
  branchMenu.close()
}

document.addEventListener('contextmenu', event => {
  event.preventDefault()
  closeMenus()
}, true)

function showFileMenu(event, node, file) {
  const menu = $('fileMenu')
  const files = selected.has(file.path) ? visibleSelection() : [file]
  const batch = files.length > 1
  const writable = !writeLocked() && !file.reason
  const whole = writable && !files.some(f => f.partial)
  const canPark = whole && !!state.head
  const { root } = state
  const paths = files.map(f => f.path)
  const heading = el('small', 'truncate', batch ? t('{0} 个文件', files.length) : displayPath(file.path))
  heading.title = paths.map(displayPath).join('\n')
  menu.append(heading)
  function item(action, title, glyph, fn, enabled = writable) {
    return fileMenu.item(action, title, glyph, fn, enabled)
  }
  item('commit', t('提交文件…'), 'commitCheck', () => {
    if (editor?.dirty) return notify('请先保存或放弃代码修改。', true)
    if (editor) finishEdit()
    selected = new Map(files.map(({ path, stamp }) => [path, selected.get(path) || { path, stamp }]))
    current = file.path
    showComposer(true)
    renderChanges()
    $('message').focus()
  })
  item('rollback', t('回滚…'), 'undo', () => organizer.park('rollback', files), canPark && files.every(f => f.status !== '??'))
  item('move', t('移动到变更列表') + '…', 'move', () => organizer.move(files))
  menu.append(el('hr'))
  item('history', t('查看 Git 历史'), 'history', () => selectLogRef('HEAD', true, file.path), true)
  item('copy', t('复制路径'), 'copy', () => copyText(paths.map(path => absolutePath(root, path)).join('\n')), true)
  menu.append(el('hr'))
  const fresh = files.filter(f => f.status === '??' || f.status === '.A')
  const staged = files.filter(f => f.status.endsWith('.') || f.status === '.A')
  if (fresh.length) item('addToVcs', t('添加到版本控制'), 'plus', () => organizer.changeFiles('addToVcs', fresh, batch))
  if (staged.length) item('unstage', t('取消暂存'), 'undo', () => organizer.changeFiles('unstage', staged, batch))
  const layer = !batch && workbench.stagingLayer(file, file.path === current ? $('diffLayer')?.value : undefined)
  if (layer) item('lineTools', t('按块或按行暂存'), 'listPlus', () => workbench.lineTools(file, layer), !writeLocked())
  const remove = item('deleteFiles', t('删除…'), 'trash', () => organizer.changeFiles('deleteFiles', files, batch),
    whole && files.every(f => ['??', '.M', '.T'].includes(f.status)))
  remove.className = 'danger'
  if (remove.disabled && staged.length) remove.title = t('请先取消暂存')
  menu.append(el('hr'))
  item('newList', t('新建变更列表') + '…', 'listPlus', () => organizer.edit(), !writeLocked())
  item('shelve', t('搁置变更…'), 'shelve', () => organizer.park('shelve', files), canPark)
  item('stash', t('储藏变更…'), 'stash', () => organizer.park('stash', files), canPark)
  fileMenu.open(node, event)
}

function renderTree() {
  fileMenu.close()
  const container = $('tree')
  const byDirectory = $('byDirectory').checked
  const byModule = $('byModule').checked
  const query = $('filter').value.trim()
  folded = query ? filterFolds : normalFolds
  const visible = query ? workFiles.filter(f => matchesFilter(f.path)) : workFiles
  $('matchCount').hidden = $('clearFilter').hidden = !$('filter').value
  $('matchCount').textContent = visible.length + ' / ' + workFiles.length
  const before = container.scrollTop
  container.replaceChildren()
  const boxes = []
  syncTreeChecks = () => boxes.forEach(fn => fn())
  function checkBox(files, label, pair) {
    const box = el('input')
    box.type = 'checkbox'
    box.setAttribute('aria-label', t('选择 {0}', label))
    const eligible = files.filter(f => !f.reason)
    box.disabled = !eligible.length
    boxes.push(() => {
      const any = eligible.some(f => selected.has(f.path))
      box.checked = any && eligible.every(f => selected.has(f.path) && !selected.get(f.path).partial)
      box.indeterminate = any && !box.checked
    })
    box.onclick = e => e.stopPropagation()
    box.onchange = () => {
      const firstCheck = !selected.size && box.checked
      const other = pair && !query && workFiles.find(f => f.path === pair && !f.reason)
      for (const { path, stamp } of other ? [...eligible, other] : eligible) {
        if (box.checked) selected.set(path, { path, stamp })
        else selected.delete(path)
      }
      syncTreeChecks()
      syncDiffChecks?.()
      controls()
      if (firstCheck) box.parentElement.scrollIntoView?.({ block: 'nearest' })
    }
    return box
  }
  function fileRow(file, parent, depth) {
    const path = file.path
    const row = el('div', 'file-row')
    if (virtual) row.style.setProperty('--depth', depth)
    row.classList.toggle('active', current === path)
    const node = button(t('查看 {0}', path), null, () => open(narrow?.matches))
    function open(full) {
      const viewer = $('workDiff')
      if (current !== path || !viewer.querySelector('.diff-header') || viewer.querySelector('.retry-diff')) {
        if (editor) return leaveEditor(() => open(full))
        current = path
        container.querySelector('.active')?.classList.remove('active')
        row.classList.add('active')
        loadDiff(viewer, path)
      }
      if (full) maximize(viewer, true)
    }
    node.ondblclick = () => open(true)
    const label = file.renamedFrom ? file.renamedFrom + ' → ' + path : file.renamedTo ? path + ' → ' + file.renamedTo : ''
    node.title = (label || path) + (file.reason ? ' · ' + t(file.reason) : '')
    node.append(fileIcon(path), fileCaption(file, byDirectory, byModule, label))
    if (file.mixed && !file.system) {
      const mixed = el('small', 'caution', t('混合'))
      mixed.title = t('已暂存') + ' / ' + t('未暂存')
      node.append(mixed)
    } else if (file.reason) node.append(el('small', 'caution', t('只读')))
    else if (!file.status.startsWith('.') && file.status !== '??') node.append(el('small', '', t('暂存')))
    node.append(fileBadge(file))
    node.setAttribute('aria-haspopup', 'menu')
    row.oncontextmenu = event => showFileMenu(event, node, file)
    node.onkeydown = event => {
      if (event.isComposing) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat) open(true)
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        moveWorkFile(event.key === 'ArrowDown' ? 1 : -1, path, true)
      } else if (event.key === ' ') {
        event.preventDefault()
        if (!event.repeat) row.querySelector('input').click()
      } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault()
        showFileMenu(event, node, file)
      }
    }
    row.append(checkBox([file], path, file.renamedFrom || file.renamedTo), node)
    parent.append(row)
    return node
  }
  const virtual = visible.length > 300
  const rows = []
  const offsets = [0]
  const entries = []
  const rendered = new Map()
  moveWorkFile = (step, path = current, keyboard = false) => {
    const shown = virtual ? entries : entries.filter(entry => !rendered.get(entry).closest('details:not([open])'))
    if (!shown.length) return
    const index = shown.findIndex(entry => entry.file.path === path)
    if (!step && index < 0) return
    const next = shown[index < 0 ? 0 : (index + step + shown.length) % shown.length]
    if (editor && step) {
      if (next.file.path === current) return
      return leaveEditor(() => moveWorkFile(step, path, keyboard))
    }
    if (virtual && !rendered.has(next)) {
      container.scrollTop = offsets[next.index]
      container.onscroll()
    }
    current = next.file.path
    const button = rendered.get(next)
    container.querySelector('.active')?.classList.remove('active')
    button?.parentElement.classList.add('active')
    button?.scrollIntoView?.({ block: 'nearest' })
    if (keyboard) button?.focus({ preventScroll: true })
    if (step) loadDiff($('workDiff'), current)
  }
  virtualGroups = virtual ? new Set() : null
  container.classList.toggle('virtual', virtual)
  container.onscroll = null
  container.resizeObserver?.disconnect()
  function append(parent, draw, height = 28) {
    if (!virtual) return draw(parent)
    rows.push(draw)
    offsets.push(offsets.at(-1) + height)
  }
  function group(parent, files, label, prefix, type, key, { custom = false, depth = 0 } = {}) {
    const top = type === 'group'
    const id = JSON.stringify([key, type, prefix])
    const open = !folded.has(id)
    if (virtual && top) virtualGroups.add(id)
    let box
    append(parent, target => {
      box = el('details', type)
      box.open = open
      const summary = el('summary')
      summary.append(icon('right'))
      if (files.length) summary.append(checkBox(files, label))
      if (!top) summary.append(icon(type === 'module' ? 'layers' : 'folder'))
      const caption = el('span', 'truncate', label)
      caption.title = type === 'module' ? (prefix || state.root) : label
      summary.append(caption, el('small', '', files.length))
      if (custom) {
        const edit = toolButton(t('编辑列表 {0}', label), 'edit', event => {
          event.preventDefault()
          organizer.edit(label)
        })
        setWriteAccess(edit)
        summary.append(edit)
      }
      box.append(summary)
      if (virtual) {
        box.style.setProperty('--depth', depth)
        summary.onclick = event => {
          if (event.defaultPrevented) return
          event.preventDefault()
          setFolded(id, open)
          renderTree()
        }
      } else box.dataset.foldId = id
      target.append(box)
    }, top ? 30 : 28)
    if (virtual && !open) return
    const { groups, leaves } = fileGroups(files, prefix, byDirectory, top && byModule, state.name)
    for (const { items, label, path, type } of groups) {
      group(box, items, label, path, type, key, { depth: depth + 1 })
    }
    for (const file of leaves) {
      const entry = { file, index: rows.length }
      entries.push(entry)
      append(box, parent => rendered.set(entry, fileRow(file, parent, depth + 1)))
    }
  }
  const tracked = visible.filter(f => !f.list && f.status !== '??')
  const untracked = visible.filter(f => !f.list && f.status === '??')
  if (tracked.length) group(container, tracked, t('默认变更列表 · 已跟踪'), '', 'group', 'tracked')
  for (const name of state.lists) {
    const items = visible.filter(f => f.list === name)
    if (items.length || !query) group(container, items, name, '', 'group', 'list:' + name, { custom: true })
  }
  if (untracked.length) group(container, untracked, t('未跟踪'), '', 'group', 'untracked')
  if (virtual) {
    if ($('showIgnored').checked) {
      virtualGroups.add('ignored')
      const paths = ignored?.paths?.filter(p => match(p, query)) || []
      append(container, parent => {
        const label = button(t('已忽略文件'), 'folder', () => {
          setFolded('ignored', !folded.has('ignored'))
          renderTree()
        }, t('已忽略文件') + ' · ' + paths.length)
        parent.append(label)
      }, 30)
      if (!folded.has('ignored')) for (const path of paths) append(container, parent => parent.append(el('div', 'ignored-path truncate', displayPath(path))))
    }
    windowRows(container, rows.length, offsets, (parent, i) => {
      if (parent.childElementCount === 1) {
        boxes.length = 0
        rendered.clear()
      }
      rows[i](parent)
    }, before, syncTreeChecks)
    $('collapse').disabled = !virtualGroups.size
    updateTreeToggle()
    return
  }
  if ($('showIgnored').checked) container.append(ignoredGroup())
  if (!container.childElementCount) empty(container, workFiles.length ? t('没有匹配的文件') : t('没有待提交的变更'), '', 'folder')
  syncTreeChecks()
  $('collapse').disabled = !container.querySelector('details')
  updateTreeToggle()
  container.scrollTop = before
}

function maximize(viewer, on) {
  const closing = !on && viewer.classList.contains('maximized')
  viewer.classList.toggle('maximized', on)
  if (closing && viewer === $('workDiff') && $('tree').classList.contains('virtual')) {
    moveWorkFile(0)
  }
  if (closing && viewer === $('historyDiff')) {
    if (compactHistory?.matches) setHistoryPreview(false)
    $('historyFiles').querySelector('.active')?.scrollIntoView?.({ block: 'nearest' })
  }
  const toggle = viewer.querySelector('.diff-max')
  if (!toggle) return
  pressed(toggle, on)
  setTip(toggle, on ? t('返回列表') + ' · Esc' : t('最大化差异'))
  toggle.replaceChildren(icon(on ? 'minimize' : 'maximize'))
}

function changeFile(viewer, step) {
  if (viewer === $('workDiff')) return moveWorkFile(step)
  const files = [...$('historyFiles').querySelectorAll('button')]
  if (!files.length) return
  const index = files.findIndex(node => node.classList.contains('active'))
  const next = files[(index + step + files.length) % files.length]
  for (let dir = next.closest('details'); dir; dir = dir.parentElement.closest('details')) dir.open = true
  next.click()
  next.scrollIntoView?.({ block: 'nearest' })
}

function hunkNav(content, hunks) {
  const nav = el('div', 'hunk-nav')
  const count = el('small', '', '1 / ' + hunks.length)
  let current = 0, lastScroll = 0
  function select(index) {
    hunks[current].classList.remove('selected-hunk')
    current = index
    hunks[current].classList.add('selected-hunk')
    count.textContent = (current + 1) + ' / ' + hunks.length
  }
  content.onscroll = () => {
    if (lastScroll === content.scrollTop) return
    lastScroll = content.scrollTop
    const top = content.getBoundingClientRect().top
    let lo = 0, hi = hunks.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (hunks[mid].getBoundingClientRect().top <= top + 2) lo = mid
      else hi = mid
    }
    if (lo !== current) select(lo)
  }
  function move(step) {
    select((current + step + hunks.length) % hunks.length)
    content.scrollTop += hunks[current].getBoundingClientRect().top - content.getBoundingClientRect().top
    lastScroll = content.scrollTop
  }
  const previous = toolButton(t('上一处变更') + ' · Shift F7', 'up', () => move(-1))
  const next = toolButton(t('下一处变更') + ' · F7', 'down', () => move(1))
  previous.className = 'prev-hunk'
  next.className = 'next-hunk'
  nav.append(previous, count, next)
  return nav
}

let pendingEdit
document.addEventListener('click', event => {
  if (!pendingEdit && !editor) return
  if (event.target.closest?.('#workDiff :is(.code, .file-editor, button)')) return
  pendingEdit = null
  if (editor && !editor.dirty && !editor.saving) finishEdit()
}, true)

function finishEdit() {
  const active = editor
  editor = null
  active.destroy()
  active.restore()
  updateTaskControls()
}

function leaveEditor(next) {
  if (editor.saving) return
  const leave = () => {
    finishEdit()
    next()
  }
  if (!editor.dirty) return leave()
  const box = modal(t('放弃未保存的修改？'), t('放弃修改'), leave, 'danger')
  box.append(el('p', '', displayPath(current)))
}

function refreshDiffViews(focus) {
  for (const viewer of [$('workDiff'), $('historyDiff')]) {
    const header = viewer.querySelector('.diff-header')
    diffViews.get(header)?.(header === focus)
  }
}

async function loadDiff(container, path, hash, previousPath, source) {
  const seq = Symbol()
  diffSeq.set(container, seq)
  if (!hash) syncDiffChecks = null
  const header = el('div', 'diff-header')
  const label = el('strong')
  const start = path.lastIndexOf('/') + 1
  if (start) label.append(el('span', 'directory truncate', displayPath(path.slice(0, start))))
  label.append(el('span', 'truncate', displayPath(path.slice(start))))
  label.title = path
  const file = el('div', 'diff-path')
  const toggle = toolButton('', 'maximize', () => maximize(container, !container.classList.contains('maximized')))
  toggle.className = 'diff-max'
  label.ondblclick = () => toggle.click()
  const prevFile = toolButton(t('上一个文件'), 'left', () => changeFile(container, -1))
  const nextFile = toolButton(t('下一个文件'), 'right', () => changeFile(container, 1))
  file.append(fileIcon(path), label, copy(t('复制路径'), absolutePath(state.root, path)), toggle)
  header.append(file, prevFile, nextFile)
  container.replaceChildren(header, el('div', 'empty', t('正在读取差异…')))
  maximize(container, container.classList.contains('maximized'))
  try {
    const { patch, patchId, truncated, layer, selectable, editable } = await api('diff', { path, hash, previousPath, layer: source })
    if (diffSeq.get(container) !== seq) return
    const { lines, plus, minus, changes } = parsePatch(patch)
    function chooseMode(value) {
      if (split === value) return
      split = preference('diff.split', value)
      refreshDiffViews(header)
    }
    const one = toolButton(t('统一差异'), 'lines', () => chooseMode(false))
    const two = toolButton(t('并排差异'), 'columns', () => chooseMode(true))
    const actions = el('div', 'diff-actions')
    const target = !hash && workFiles.find(f => f.path === path)
    const canPick = selectable && patchId && changes.length && layer === 'all' && target?.regular &&
      !target.reason && !target.system && !target.renamedFrom && ['.M', 'M.', 'A.', '??'].includes(target.status)
    const part = target && selected.get(path)?.partial
    if (part && (!canPick || part.patchId !== patchId)) {
      selected.delete(path)
      syncTreeChecks()
      controls()
      notify('部分文件已变化，已取消对应勾选')
    }
    const hunkAction = !hash && workbench.attachDiff(actions, target, layer,
      value => loadDiff(container, path, null, null, value))
    let pane, checks
    const canEdit = editable && target?.regular && !target.system && (!target.reason || target.mixed)
    const editLine = canEdit && (lines.find(l => l.type === 'add')?.right || lines.find(l => l.right)?.right)
    if (canEdit && !editLine) {
      const edit = toolButton(t('编辑工作区文件'), 'edit', () => openEditor(1))
      edit.className = 'edit-file'
      setWriteAccess(edit)
      actions.append(edit)
    }
    async function openEditor(line, column = 0, top) {
      if (pendingEdit?.header === header || editor || writeLocked()) return
      const { revision } = state
      const files = [{ path, stamp: target.stamp }]
      const opening = pendingEdit = { header }
      header.setAttribute('aria-busy', 'true')
      try {
        const { text, original, token } = await api('editFile', { revision, files, layer, patchId })
        if (pendingEdit !== opening || diffSeq.get(container) !== seq || revision !== state.revision ||
            writeLocked() || editor || mode !== 'work' || dialogOpen()) return
        fileMenu.close()
        const preview = [...actions.children]
        const scroll = [...container.querySelectorAll('.code, .column')].map(({ scrollTop, scrollLeft }) => ({ scrollTop, scrollLeft }))
        const bar = container.querySelector('.diff-base')
        const count = bar.querySelector('.change-count')
        pane = editor = createFileEditor({
          path, text, original, changes, checks, line, column, top,
          changed() {
            if (count) count.hidden = pane.dirty
            updateTaskControls()
          },
          save: text => perform('saveFile', { files, layer, token, text, confirmed: true }, '正在保存…'),
          close: () => leaveEditor(refresh)
        })
        pane.restore = () => {
          pane = null
          actions.replaceChildren(...preview)
          changeMode(split, false)
          container.querySelectorAll('.code, .column').forEach((node, i) => Object.assign(node, scroll[i]))
        }
        bar.replaceChildren(bar.firstChild, pane.nav, pane.status)
        if (count) pane.status.before(count)
        actions.replaceChildren(pane.positive, pane.negative, pane.search, modes, pane.submit, pane.cancel)
        container.replaceChildren(header, bar, pane.host)
        updateOptions()
      } catch (err) {
        if (pendingEdit !== opening) return
        if (pane) finishEdit()
        if (diffSeq.get(container) === seq) notify(err.message, true)
      } finally {
        if (pendingEdit === opening) pendingEdit = null
        if (pendingEdit?.header !== header) header.removeAttribute('aria-busy')
      }
    }
    const modes = el('div', 'diff-modes')
    modes.append(one, two)
    const find = createDiffSearch()
    diffViews.set(header, focus => {
      if (two.getAttribute('aria-pressed') !== String(split)) changeMode(split, focus)
      else updateOptions()
    })
    function updateOptions() {
      const content = container.querySelector('.code')
      content?.classList.toggle('wrap', wrap)
      content?.classList.toggle('sync', sync)
      pane?.display({ split, wrap, sync })
    }
    actions.append(el('b', 'positive', '+' + plus), el('b', 'negative', '−' + minus), find.button, modes)
    header.append(actions)
    function changeMode(value, focusSearch = true) {
      pressed(one, !value)
      pressed(two, value)
      if (pane) return updateOptions()
      const bar = el('div', 'diff-base')
      bar.append(el('span', '', hash ? t('父版本') : layer === 'work' ? t('暂存区') : state.head ? 'HEAD' : t('空仓库')),
        el('span', '', hash ? hash.slice(0, 8) : layer === 'index' ? t('暂存区') : t('工作区')))
      const { content, sources, hunks } = codeView(lines, value, selectable && hunkAction)
      if (canPick) {
        const selection = bindChangeChecks(content, sources, changes, bar, groups => {
          const file = { path, stamp: target.stamp }
          if (groups.length && groups.length < changes.length) {
            file.partial = { patchId, rows: groups.flatMap(group => group.map(line => line.row)),
              count: groups.length, total: changes.length }
          }
          if (groups.length) selected.set(path, file)
          else selected.delete(path)
          syncTreeChecks()
          syncDiffChecks()
          controls()
        })
        checks = selection.checks
        syncDiffChecks = () => selection.update(selected.get(path))
        syncDiffChecks()
      }
      if (editLine) bindEditLines(content, sources, openEditor, editLine)
      if (hunks.length > 1) bar.firstChild.after(hunkNav(content, hunks))
      container.replaceChildren(header, find.bar, bar, lines.length ? content : el('div', 'empty', t('没有可显示的文本差异')))
      updateOptions()
      find.attach(sources, focusSearch)
      if (truncated) container.append(el('div', 'banner', t('仅预览前 3,500 行或 24 万字符，统计不完整。')))
    }
    changeMode(split)
  } catch (err) {
    if (diffSeq.get(container) !== seq) return
    const error = el('div', 'empty', localMessage(err.message))
    const retry = button(t('重新读取差异'), 'refresh', () => loadDiff(container, path, hash, previousPath, source), t('重新读取差异'))
    retry.className = 'outline retry-diff'
    error.append(retry)
    container.replaceChildren(header, error)
  }
}

function selectLogRef(ref, fromPicker = false, path) {
  if (compactHistory?.matches) showRefs(false)
  $('log').classList.remove('detail-only')
  logRef = ref
  pickAnchor = null
  logPath = path
  restoreHistoryPreview()
  if (path) showDetail = true
  limit = 150
  activeCommit = null
  if (fromPicker) {
    logExpanded.clear()
    for (const id of ['findRef', 'findCommit', 'period', 'author']) $(id).value = ''
    return tab('log')
  }
  renderRefs()
  loadLog()
}

function renderRefs() {
  $('fileLog').hidden = !logPath
  $('logPath').textContent = displayPath(logPath || '')
  $('logPath').title = logPath || ''
  const box = $('refs')
  const top = box.scrollTop
  box.replaceChildren()
  for (const [ref, name, glyph] of [['HEAD', t('当前分支'), 'commit'], ['--all', t('所有分支'), 'layers']]) {
    const node = button(name, glyph, () => selectLogRef(ref))
    node.append(el('span', 'truncate', name))
    node.classList.toggle('active', logRef === ref)
    box.append(node)
  }
  renderRefTree(box, state, {
    query: $('findRef').value, expanded: logExpanded, active: logRef, select: r => selectLogRef(r.ref), context: branchMenu.open
  })
  box.scrollTop = top
}

function canPick(targets) {
  return !writeLocked() && !!state.head && !!state.branch && targets.length > 0 && targets.length <= 50 &&
    targets.every(c => visibleCommits.has(c.hash))
}

function showCommitMenu(event, row, commit) {
  const targets = picked.has(commit.hash) ? [...picked.values()] : [commit]
  const label = targets.length > 1 ? t('已选提交：{0}', targets.length) : commit.hash.slice(0, 9) + ' · ' + commit.subject
  commitMenu.close()
  $('commitMenu').append(el('small', 'truncate', label))
  commitMenu.item('cherryPick', t('挑选提交 · Cherry-pick'), 'cherry', () => workbench.pickCommits(targets, activeDetail), canPick(targets))
  if (targets.length === 1) {
    const writable = !writeLocked() && !!state.head
    const local = writable && !!state.branch
    commitMenu.item('revert', t('反向提交 · Revert'), 'undo', () => workbench.revertCommit(commit, activeDetail), local)
    commitMenu.item('create', t('新建分支'), 'branchPlus', () => chooseBranch(true, commit), writable)
    commitMenu.item('createTag', t('新建标签…'), 'tag', () => workbench.createTag(commit), writable)
    if (commit.hash === state.head) {
      commitMenu.item('amend', t('修订上次提交 · Amend'), 'edit', startAmend, local)
      commitMenu.item('undo', t('撤销最近提交并保留改动'), 'undo', workbench.undoCommit, local && commit.parents.length)
    } else {
      commitMenu.item('resetSoft', t('软重置到此提交…'), 'history', () => workbench.resetSoft(commit), local)
    }
  } else if (targets.length === 2) {
    commitMenu.item('compareCommits', t('比较提交'), 'columns', () => workbench.compareCommits(targets))
  }
  commitMenu.item('copy', t('复制提交 ID'), 'copy', () => copyText(commit.hash))
  commitMenu.open(row, event)
}

function syncCommitSelection() {
  for (const row of $('timeline').querySelectorAll('.log-row')) {
    pressed(row, picked.has(row.value))
    if (row.value === activeCommit?.hash) row.setAttribute('aria-current', 'true')
    else row.removeAttribute('aria-current')
  }
}

function updatePicked() {
  const hidden = [...picked.keys()].filter(hash => !visibleCommits.has(hash)).length
  $('picked').hidden = picked.size < 2 && !hidden
  const count = [t('已选提交：{0}', picked.size)]
  if (hidden) count.push(t('筛选隐藏 {0}', hidden))
  if (picked.size > 50) count.push(t('每次最多挑选 50 条提交'))
  $('pickCount').textContent = count.join(' · ')
  $('compareCommits').disabled = picked.size !== 2
  $('pickCommit').disabled = $('pickMany').disabled = !canPick([...picked.values()])
}
$('clearPicked').onclick = () => {
  picked.clear()
  pickAnchor = null
  syncCommitSelection()
  updatePicked()
}
$('compareCommits').onclick = () => workbench.compareCommits([...picked.values()])
$('pickCommit').onclick = $('pickMany').onclick = () => workbench.pickCommits([...picked.values()], activeDetail)

function clearLogPreview() {
  $('log').classList.remove('detail-only')
  maximize($('historyDiff'), false)
  detailSeq++
  activeDetail = null
  $('inspect').hidden = true
  $('inspect').removeAttribute('aria-busy')
  diffSeq.delete($('historyDiff'))
  $('historyDiff').replaceChildren()
}

async function loadLog(keepScroll = false, append = false) {
  commitMenu.close()
  window.clearTimeout(searchTimer)
  const seq = ++logSeq
  const box = $('timeline')
  if (!keepScroll) {
    clearLogPreview()
    commits = []
    visibleCommits.clear()
    updatePicked()
    more = false
    box.onscroll = null
    box.resizeObserver?.disconnect()
    box.replaceChildren(el('div', 'empty', t('正在读取历史…')))
  }
  try {
    const author = $('author').value
    const query = $('findCommit').value
    const days = Number($('period').value)
    const result = await api('log', { ref: logRef, limit, offset: append ? commits.length : 0, path: logPath, query, author, days })
    if (seq !== logSeq) return
    commits = append ? commits.concat(result.rows) : result.rows
    more = result.more
    for (const commit of commits) logAuthors.add(commit.author)
    $('author').replaceChildren(new Option(t('所有作者'), ''))
    for (const name of logAuthors) $('author').add(new Option(name, name))
    $('author').value = author
    drawLog({ keepDetail: keepScroll })
    if (!keepScroll) box.scrollTop = 0
  } catch (err) {
    if (seq === logSeq) {
      box.onscroll = null
      box.resizeObserver?.disconnect()
      clearLogPreview()
      commits = []
      visibleCommits.clear()
      updatePicked()
      empty(box, localMessage(err.message), '', 'history')
    }
  }
}

function drawLog({ keepDetail = false, instant = false } = {}) {
  const query = $('findCommit').value
  const rows = instant ? commits.filter(c => [c.subject, c.hash, c.author, c.refs].some(value => match(value, query))) : commits
  commitMenu.close()
  visibleCommits = new Set(rows.map(row => row.hash))
  if (!visibleCommits.has(pickAnchor)) pickAnchor = null
  updatePicked()
  const filtered = query || $('author').value || $('period').value
  const showGraph = !logPath && !filtered
  const { graph, width } = showGraph ? layout(commits) : {}
  const box = $('timeline')
  const focused = box.contains(document.activeElement) && document.activeElement.value
  const scroll = instant ? 0 : box.scrollTop
  box.onscroll = null
  box.resizeObserver?.disconnect()
  box.replaceChildren()
  if (!rows.length) {
    clearLogPreview()
    const none = logPath ? t('该文件暂无提交记录') : t('暂无提交')
    empty(box, instant ? t('正在读取历史…') : filtered ? t('没有匹配的提交') : none, '', 'history')
    return
  }
  let selectedRow = rows.find(c => c.hash === activeCommit?.hash) || rows[0]
  function selectRow(index, event) {
    const c = rows[index]
    const additive = event.ctrlKey || event.metaKey
    if (event.shiftKey) {
      pickAnchor ||= selectedRow.hash
      const start = rows.findIndex(r => r.hash === pickAnchor)
      if (!additive) picked.clear()
      for (let i = Math.max(start, index); i >= Math.min(start, index); i--) picked.set(rows[i].hash, rows[i])
    } else if (additive) {
      if (picked.has(c.hash)) picked.delete(c.hash)
      else picked.set(c.hash, c)
      pickAnchor = picked.size ? c.hash : null
    } else {
      picked.clear()
      picked.set(c.hash, c)
      pickAnchor = c.hash
    }
    selectedRow = picked.has(c.hash) ? c : rows.find(r => picked.has(r.hash)) || c
    selectCommit(selectedRow, { keepDetail: true, repeat: event.repeat })
    syncCommitSelection()
    updatePicked()
  }
  const rowHeight = 38
  function focusRow(index) {
    const selector = '.log-row[value="' + rows[index].hash + '"]'
    if (!box.querySelector(selector) && box.onscroll) {
      box.scrollTop = index * rowHeight
      box.onscroll()
    }
    const node = box.querySelector(selector)
    node?.focus({ preventScroll: true })
    node?.scrollIntoView?.({ block: 'nearest' })
  }
  function rowAt(parent, index) {
    if (index === rows.length) {
      const next = toolButton(t('加载更多提交'), 'down', () => {
        next.disabled = true
        loadLog(true, true)
      })
      next.className = 'more'
      parent.append(next)
      return
    }
    const c = rows[index]
    const row = el('button', 'log-row')
    row.value = c.hash
    pressed(row, picked.has(c.hash))
    const isHead = c.hash === state.head
    row.title = c.subject + '\n' + c.hash + '\n' + c.refs
    if (c === selectedRow) row.setAttribute('aria-current', 'true')
    if (showGraph) row.append(graphSvg(graph[index], width, isHead))
    else row.append(icon('commit'))
    const subject = el('span', 'subject')
    subject.append(el('span', 'truncate', c.subject || t('（无标题）')))
    if (c.refs) {
      const kind = isHead ? 'head' : c.refs.includes('tag: ') ? 'tag' : 'branch'
      subject.append(el('small', 'ref truncate ' + kind, c.refs))
    }
    row.append(subject, el('span', 'author truncate', c.author), el('time', '', time(c.date)), el('code', '', c.hash.slice(0, 7)))
    row.setAttribute('aria-haspopup', 'menu')
    row.oncontextmenu = event => showCommitMenu(event, row, c)
    row.onkeydown = event => {
      if (event.isComposing) return
      const moves = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1 }
      if (!event.ctrlKey && !event.metaKey && !event.altKey && Object.hasOwn(moves, event.key)) {
        event.preventDefault()
        const next = moves[event.key]
        if (!rows[next] || next === index) return
        if (event.shiftKey) pickAnchor ||= c.hash
        selectRow(next, event)
        focusRow(next)
      } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault()
        showCommitMenu(event, row, c)
      } else if ((event.key === ' ' || event.key === 'Enter') && (event.ctrlKey || event.metaKey || event.shiftKey)) {
        event.preventDefault()
        if (!event.repeat) selectRow(index, event)
      }
    }
    row.onclick = event => selectRow(index, event)
    row.ondblclick = () => {
      if (!showDetail) {
        showDetail = true
        selectCommit(c)
      }
      $('log').classList.toggle('detail-only')
      if (!compactHistory?.matches) previewHistoryFile()
    }
    parent.append(row)
  }
  const count = rows.length + (more && !instant ? 1 : 0)
  if (count > 100) windowRows(box, count, rowHeight, rowAt, scroll)
  else {
    for (let i = 0; i < count; i++) rowAt(box, i)
    box.scrollTop = scroll
  }
  selectCommit(selectedRow, { keepDetail })
  if (focused && visibleCommits.has(focused)) focusRow(rows.findIndex(c => c.hash === focused))
}

async function selectCommit(c, { keepDetail = false, repeat = false } = {}) {
  const same = activeCommit?.hash === c.hash
  if (!same) activePath = c.path || ''
  activeCommit = c
  const inspect = $('inspect')
  if (keepDetail && same && showDetail && !inspect.hidden && (activeDetail || inspect.hasAttribute('aria-busy'))) return
  const seq = ++detailSeq
  diffSeq.delete($('historyDiff'))
  maximize($('historyDiff'), false)
  pressed($('hideDetail'), showDetail)
  inspect.hidden = !showDetail
  activeDetail = null
  if (!showDetail) {
    inspect.removeAttribute('aria-busy')
    return
  }
  inspect.setAttribute('aria-busy', 'true')
  const viewer = $('historyDiff')
  viewer.replaceChildren()
  $('historyPreview').disabled = $('historyGrouping').disabled = $('historyFold').disabled = true
  $('historyCount').textContent = ''
  const meta = $('meta')
  meta.replaceChildren(el('code', '', c.hash.slice(0, 9)), copy(t('复制提交 ID'), c.hash), el('span', 'truncate', c.author))
  meta.scrollTop = 0
  function message(text) {
    empty($('historyFiles'), text)
    if (!viewer.hidden) empty(viewer, text)
  }
  message(t('正在加载…'))
  try {
    if (repeat) {
      await new Promise(resolve => window.setTimeout(resolve, 90))
      if (seq !== detailSeq) return
    }
    const detail = await api('detail', { hash: c.hash })
    if (seq !== detailSeq || !viewer.isConnected) return
    const actions = toolButton(t('历史操作'), 'layers', () => workbench.historyActions(c, detail, activePath))
    actions.id = 'historyActions'
    setWriteAccess(actions)
    const msg = el('p', '', detail.message)
    msg.title = detail.message
    meta.prepend(msg)
    meta.append(actions, el('div', 'hint', time(c.date) + (c.parents.length > 1 ? ' · ' + t('与第一父提交比较') : '')))
    if (c.refs) meta.append(el('div', 'hint', c.refs))
    $('historyCount').textContent = t('{0} 个文件有变更', detail.files.length)
    if (!detail.files.length) return message(t('此提交没有文件变化'))
    if (c.path && !detail.files.some(f => f.path === c.path)) return message(t('此提交没有该文件'))
    if (activePath && !detail.files.some(f => f.path === activePath)) activePath = ''
    activeDetail = detail
    await historyFiles()
    if (seq !== detailSeq || !viewer.isConnected) return
    $('historyPreview').disabled = false
    viewer.replaceChildren()
    if (!viewer.hidden) previewHistoryFile()
  } catch (err) {
    if (seq === detailSeq && viewer.isConnected) message(localMessage(err.message))
  } finally {
    if (seq === detailSeq) inspect.removeAttribute('aria-busy')
  }
}

function restoreHistoryPreview() {
  setHistoryPreview(!!logPath || (!compactHistory?.matches && !!preference('log.preview')))
}

function setHistoryPreview(open) {
  $('historyDiff').hidden = !open
  pressed($('historyPreview'), open)
}

function previewHistoryFile(full = false) {
  const viewer = $('historyDiff')
  setHistoryPreview(true)
  if (full) maximize(viewer, true)
  if (activeDetail && !viewer.firstChild) {
    loadDiff(viewer, activePath, activeCommit.hash, activePath === activeCommit.path ? activeCommit.previousPath : undefined)
  }
}

$('historyPreview').onclick = () => {
  if (compactHistory?.matches) return previewHistoryFile(true)
  preference('log.preview', $('historyDiff').hidden)
  if ($('historyDiff').hidden) return previewHistoryFile()
  $('log').classList.remove('detail-only')
  setHistoryPreview(false)
}

function selectHistoryFile(node, full = false) {
  if (activePath !== node.value) {
    $('historyFiles').querySelector('.active')?.classList.remove('active')
    node.classList.add('active')
    activePath = node.value
    $('historyDiff').replaceChildren()
  }
  previewHistoryFile(full)
}

bindListKeys($('historyFiles'), '.file-row button', selectHistoryFile)
const drawHistoryFiles = createReviewTree($('historyFiles'), $('historyFold'), (node, file) => {
  activePath ||= file.path
  node.value = file.path
  node.classList.toggle('active', activePath === file.path)
  node.onclick = () => selectHistoryFile(node, compactHistory?.matches)
  node.ondblclick = () => selectHistoryFile(node, true)
  node.onkeydown = event => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (!event.repeat) selectHistoryFile(node, true)
  }
})

async function historyFiles() {
  const grouping = $('historyGrouping')
  const detail = activeDetail
  const seq = detailSeq
  if (grouping.value === 'module' && !detail.roots) {
    grouping.disabled = true
    try {
      const { roots } = await api('moduleRoots', { hash: activeCommit.hash })
      detail.roots = roots
    } catch {
      detail.roots = []
    }
    if (seq !== detailSeq || !grouping.isConnected) return
  }
  grouping.disabled = false
  const reveal = !!activePath
  drawHistoryFiles(detail.files, grouping.value, state.name, detail.roots)
  if (reveal) $('historyFiles').querySelector('.active')?.scrollIntoView?.({ block: 'nearest' })
}
$('historyGrouping').onchange = () => {
  preference('log.grouping', $('historyGrouping').value)
  historyFiles()
}

function modal(title, confirm, action, confirmClass = 'primary') {
  branchMenu.close()
  refreshBranchPicker = null
  const source = state
  if ($('dialog').open) $('dialog').close()
  $('dialog').classList.remove('floating')
  $('title').textContent = title + ' · ' + state.name
  $('title').title = state.root
  $('ok').hidden = false
  $('ok').className = confirmClass
  $('ok').querySelector('span').textContent = confirm
  $('ok').disabled = false
  $('ok').onclick = () => {
    $('dialog').close()
    if (source !== state) return notify('仓库或文件已变化，请刷新后重新确认。', true)
    action?.()
  }
  $('body').replaceChildren()
  $('dismissPush')?.remove()
  $('dialog').showModal()
  return $('body')
}

function runBranchAction(op, branch, dest) {
  if (!state.refs.includes(branch) || (writeLocked() && !['compare', 'compareWorktree'].includes(op))) return
  if ($('dialog').open) $('dialog').close()
  if (op === 'switch') {
    if (trackingCollision(dest)) return chooseBranch(true, dest, true)
    return perform('switch', { ref: dest.ref, oid: dest.oid, strategy: 'prompt' }, '切换中…')
  }
  if (op === 'create') return chooseBranch(true, branch)
  if (op === 'compare') return workbench.compareBranch(branch)
  if (op === 'compareWorktree') return workbench.compareWorktree(branch)
  if (op === 'merge') return confirmMerge(branch)
  if (op === 'push') return workbench.pushDialog({ chosen: branch })
  if (op === 'update' && branch.name === state.branch) return confirmUpdate()
  if (['renameBranch', 'deleteBranch', 'trackBranch', 'untrackBranch'].includes(op)) {
    return workbench.manageBranch(branch, op)
  }
  workbench.branchDialog(op === 'update' ? 'updateBranch' : op, branch, dest)
}

function trackingCollision(dest) {
  if (dest.type !== 'remotes') return false
  const remote = state.remotes.find(r => dest.name.startsWith(r.name + '/'))
  return remote && state.refs.some(r => r.type === 'heads' && r.name === dest.name.slice(remote.name.length + 1))
}

function chooseBranch(create = false, source, track = false, saved) {
  if (create) {
    const input = el('input', 'field')
    const base = source?.hash ? { hash: source.hash, confirmed: true } : source ? { ref: source.ref, oid: source.oid, track } : {}
    const box = modal(t('新建分支'), t('创建并切换'), () =>
      perform('create', { ...base, name: input.value.trim() }, '创建分支中…'))
    if (track) box.append(el('p', 'caution', t('同名本地分支已存在，请输入新的跟踪分支名。')))
    input.placeholder = t('例如 feature/report')
    input.setAttribute('aria-label', t('新分支名'))
    input.oninput = () => { $('ok').disabled = !input.value.trim() }
    $('ok').disabled = true
    const label = source?.hash ? source.hash.slice(0, 9) + ' · ' + source.subject : source && source.name + ' · ' + source.oid.slice(0, 9)
    box.append(el('p', 'target', source ? t('基于「{0}」创建并切换，保留不冲突的本地变更。', label)
      : t('基于 {0} 创建，保留当前工作区变更。', state.branch || state.head.slice(0, 8))), input)
    input.focus()
    return
  }
  let chosen, destination
  const box = modal(t('分支与标签'), t('切换'), () => {
    if (chosen.type === 'tags') selectLogRef(chosen.ref, true)
    else runBranchAction('switch', chosen, destination)
  })
  const expanded = saved?.expanded || new Map()
  const search = el('label', 'search grow')
  const input = el('input')
  input.type = 'search'
  input.placeholder = t('查找分支或标签')
  input.setAttribute('aria-label', input.placeholder)
  search.append(icon('search'), input)
  const createButton = toolButton(t('新建分支'), 'branchPlus', () => { $('dialog').close(); chooseBranch(true) })
  createButton.disabled = !state.head || writeLocked()
  const toolbar = el('div', 'row')
  toolbar.append(search, createButton)
  const list = el('div', 'branch-list ref-tree scroll')
  const actions = el('div', 'ref-actions')
  const name = el('code', 'truncate')
  const log = button(t('查看日志'), 'history', () => {
    $('dialog').close()
    selectLogRef(chosen.ref, true)
  }, t('查看日志'))
  const merge = button(t('合并到当前分支…'), 'merge', () => {
    $('dialog').close()
    confirmMerge(chosen)
  }, t('合并到当前分支…'))
  merge.id = 'mergeBranch'
  const compare = button(t('比较分支'), 'columns', () => workbench.compareBranch(chosen), t('比较分支'))
  compare.id = 'compareBranch'
  const manage = button(t('管理本地分支'), 'edit', () => workbench.manageBranch(chosen), t('管理本地分支'))
  manage.id = 'manageBranch'
  actions.append(name, log, compare, manage, merge)
  box.append(toolbar, list, actions)
  if (workFiles.length) box.append(el('p', 'hint', t('切换和快进会保留不冲突的本地改动。')))

  function select(r) {
    chosen = r
    const tag = r.type === 'tags'
    const current = 'refs/heads/' + state.branch
    destination = checkoutTarget(state, r)
    name.textContent = destination === r ? r.name : r.name + ' → ' + destination.name
    name.title = name.textContent
    actions.hidden = false
    log.hidden = tag
    manage.hidden = r.type !== 'heads'
    manage.disabled = writeLocked() || (!!r.checkedOut && r.ref !== current)
    merge.disabled = writeLocked()
    merge.hidden = tag || r.ref === current || !state.branch || !state.head
    $('ok').disabled = !tag && (writeLocked() || destination.ref === current || !!destination.checkedOut)
    $('ok').querySelector('span').textContent = tag ? t('查看日志') : destination !== r ? t('切换本地分支')
      : trackingCollision(destination) ? t('检出为新名称…') : r.type === 'remotes' ? t('跟踪并切换') : t('切换')
  }

  input.oninput = () => {
    branchMenu.close()
    chosen = destination = null
    actions.hidden = merge.hidden = true
    $('ok').disabled = true
    $('ok').querySelector('span').textContent = t('切换')
    list.replaceChildren()
    renderRefTree(list, state, { query: input.value, expanded, select, context: branchMenu.open, picker: true })
    list.scrollTop = 0
  }
  input.value = saved?.query || ''
  input.oninput()
  input.focus()
  if (saved) {
    const chosenRow = [...list.querySelectorAll('[data-ref]')].find(row => row.dataset.ref === saved.ref)
    if (chosenRow && state.refs.some(ref => ref.ref === saved.ref && ref.oid === saved.oid)) {
      chosenRow.click()
      if (saved.focusRow) chosenRow.focus({ preventScroll: true })
    }
    list.scrollTop = saved.scroll
  }
  refreshBranchPicker = () => chooseBranch(false, null, false, {
    expanded, query: input.value, ref: chosen?.ref, oid: chosen?.oid, scroll: list.scrollTop,
    focusRow: list.contains(document.activeElement)
  })
}

function confirmConflicts(op, dest, { conflicts, problem }) {
  const paths = new Set(conflicts)
  const files = state.files.filter(f => paths.has(f.path))
  const currentBranch = state.branch || state.head.slice(0, 8)
  const title = op === 'switch' ? t('切换分支会覆盖本地变更') : op === 'update' ? t('更新会覆盖本地变更') : t('合并会覆盖本地变更')
  const target = op === 'switch' ? currentBranch + ' → ' + dest.name
    : dest.name + ' (' + dest.oid.slice(0, 8) + ') → ' + currentBranch
  function showFiles(box) {
    box.append(el('p', 'target', target))
    organizer.scope(box, conflicts)
  }
  if (problem || files.length !== paths.size || files.some(f => f.reason)) {
    const box = modal(title, t('查看变更'), () => tab('work'))
    showFiles(box)
    box.append(el('p', 'caution', localMessage(problem || '仓库或文件已变化，请刷新后重新确认。')))
    return
  }
  const retry = strategy => perform(op, {
    ref: dest.ref, oid: dest.oid, strategy, confirmed: true, files: files.map(({ path, stamp }) => ({ path, stamp }))
  }, op === 'update' ? '正在更新…' : '切换中…')
  if (op === 'update') {
    const box = modal(title, t('智能更新'), () => retry('smart'))
    showFiles(box)
    box.append(el('p', '', t('仅储藏以上改动，快进后尝试恢复，并保留储藏副本。若恢复时有冲突，可在顶部处理。')))
    return
  }
  const confirmForce = () => {
    const box = modal(t('强制切换分支'), t('确认强制切换'), () => retry('stash'), 'danger')
    showFiles(box)
    box.append(el('p', 'caution', t('以上改动将从工作区和暂存区移出，只保留在「储藏」中。切换后不会自动恢复。')))
  }
  const untracked = files.some(f => f.status === '??')
  const box = modal(title, untracked ? t('强制切换…') : t('智能切换'),
    untracked ? confirmForce : () => retry('smart'), untracked ? 'danger' : 'primary')
  showFiles(box)
  if (untracked) {
    box.append(el('p', 'caution', t('未跟踪文件与目标同名，无法自动恢复。')), el('p', '', t('强制切换会先储藏以上改动。')))
    return
  }
  box.append(el('p', '', t('智能切换会先储藏以上改动，切换后尝试恢复，保留储藏副本。若有冲突，可在顶部处理。')))
  const force = button(t('强制切换…'), 'stash', () => {
    $('dialog').close()
    confirmForce()
  }, t('强制切换…'))
  force.className = 'danger'
  box.append(force)
}

function confirmMerge(source) {
  const box = modal(t('合并到当前分支'), t('确认合并'), () =>
    perform('merge', { ref: source.ref, oid: source.oid, strategy: 'prompt' }, '正在合并…'))
  const kind = source.type === 'heads' ? t('本地分支') : t('远端分支')
  box.append(el('p', 'target', kind + ' · ' + source.name + ' (' + source.oid.slice(0, 8) + ') → ' +
    state.branch + ' (' + state.head.slice(0, 8) + ')'))
  if (source.type === 'remotes') box.append(el('p', '', t('使用上次抓取的远端提交，不会自动抓取或推送。')))
  box.append(el('p', '', workFiles.length
    ? t('快进会保留不冲突的改动。分叉合并可能创建提交，需先提交或取消暂存已有变更。')
    : t('能快进时直接更新，分叉时可能创建合并提交。')),
    el('p', 'caution', t('若有冲突，合并会暂停。可在顶部解决冲突或中止操作。')))
}

function submit(both) {
  if ($('commit').disabled || (both && $('both').disabled)) return
  const op = amendment ? 'amend' : 'commit'
  if (!hiddenCount() && !failedReview(op)) {
    const files = [...selected.values()]
    return perform(op, { files, message: $('message').value, confirmed: true }, '正在提交…', both)
  }
  workbench.review(both, op)
}

function tab(next, remember = true) {
  if (!state) return
  if (remember && next !== mode) preference('tab', next)
  maximize($('workDiff'), false)
  maximize($('historyDiff'), false)
  $('log').classList.remove('detail-only')
  if (mode === 'log' && next !== 'log') {
    window.clearTimeout(searchTimer)
    logSeq++
    detailSeq++
    diffSeq.delete($('historyDiff'))
    $('timeline').onscroll = null
    $('timeline').resizeObserver?.disconnect()
  }
  mode = next
  for (const id of ['work', 'log', 'shelf', 'stash']) pressed($(id + 'Tab'), mode === id)
  $('work').hidden = mode !== 'work'
  $('log').hidden = mode !== 'log'
  $('saved').hidden = mode !== 'shelf' && mode !== 'stash'
  organizer.showSaved(mode)
  if (mode === 'log') {
    restoreHistoryPreview()
    renderRefs()
    loadLog()
  }
}

$('workTab').onclick = () => tab('work')
$('shelfTab').onclick = () => tab('shelf')
$('stashTab').onclick = () => tab('stash')
$('repository').onchange = () => {
  const repoId = Number($('repository').value)
  $('repository').value = String(state.repoId)
  if ($('dialog').classList.contains('floating') && $('dialog').open) $('dialog').close()
  if (repoId !== state.repoId && !$('dialog').open) refresh({ repoId })
}
$('logTab').onclick = () => tab('log')
$('clearFileLog').onclick = () => selectLogRef(logRef)
$('retry').onclick = $('refresh').onclick = () => refresh()
$('reconnect').onclick = () => refresh({ renew: true })
$('branch').onclick = () => chooseBranch()
$('newBranch').onclick = () => chooseBranch(true)
$('fetch').onclick = () => perform('fetch', {}, '正在抓取…')
$('push').onclick = workbench.resumePush
$('update').onclick = confirmUpdate
function confirmUpdate() {
  workbench.updateDialog()
}
$('back').onclick = $('cancel').onclick = () => $('dialog').close()
$('toggleComposer').onclick = () => {
  showComposer($('commitFields').hidden)
  if (!$('commitFields').hidden) $('message').focus()
}
$('commit').onclick = () => submit(false)
$('both').onclick = () => submit(true)
$('amendQuick').onchange = () => {
  if ($('amendQuick').checked) return startAmend()
  leaveAmend()
  controls()
}
$('message').oninput = () => {
  if (generation) generation.edited = true
  if (!amendment) saveDraft(state, $('message').value)
  const task = tasks.get(state.repoId)
  if (task) task.edited = true
  controls()
}
$('message').onkeydown = e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
    e.preventDefault()
    submit(false)
  }
}
$('filter').onkeydown = $('findCommit').onkeydown = event => {
  if (event.key !== 'ArrowDown' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const row = event.target === $('filter')
    ? [...$('tree').querySelectorAll('.file-row button')].find(node => !node.closest('details:not([open])'))
    : $('timeline').querySelector('.log-row')
  if (!row) return
  event.preventDefault()
  row.focus()
}
$('filter').oninput = () => {
  filterFolds.clear()
  $('tree').scrollTop = 0
  renderChanges(state)
}
$('clearFilter').onclick = () => {
  $('filter').value = ''
  $('filter').oninput()
  $('filter').focus()
}
function hasOpenGroup() {
  if (virtualGroups) return [...virtualGroups].some(id => !folded.has(id))
  return !!$('tree').querySelector('.group[open]')
}
function updateTreeToggle() {
  const node = $('collapse')
  const collapse = hasOpenGroup()
  const tip = collapse ? t('折叠全部目录') : t('展开全部目录')
  if (node.dataset.tip === tip) return
  setTip(node, tip)
  node.replaceChildren(icon(collapse ? 'collapse' : 'expand'))
}
$('tree').addEventListener('toggle', ({ target }) => {
  if (target.dataset.foldId) setFolded(target.dataset.foldId, !target.open)
  if (target.parentElement === $('tree')) updateTreeToggle()
}, true)
$('collapse').onclick = () => {
  const open = !hasOpenGroup()
  if (open) folded.clear()
  if (virtualGroups) {
    if (!open) for (const id of virtualGroups) folded.add(id)
    saveFolds()
    return renderTree()
  }
  for (const node of $('tree').querySelectorAll('details[data-fold-id]')) {
    node.open = open
    if (!open) folded.add(node.dataset.foldId)
  }
  saveFolds()
  updateTreeToggle()
}
function showViewOptions(open) {
  $('viewOptions').hidden = !open
  $('grouping').setAttribute('aria-expanded', String(open))
  if (open) $('byDirectory').focus()
}
$('grouping').onclick = () => showViewOptions($('viewOptions').hidden)
function dismissViewOptions(e) {
  if (!$('viewOptions').hidden && !$('groupingControl').contains(e.target)) showViewOptions(false)
}
document.addEventListener('click', dismissViewOptions, true)
document.addEventListener('focusin', dismissViewOptions)
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || $('viewOptions').hidden) return
  e.preventDefault()
  showViewOptions(false)
  $('grouping').focus()
})
window.addEventListener('blur', () => showViewOptions(false))
const refsKey = () => compactHistory?.matches ? 'log.compactRefs' : 'log.showRefs'
function restoreRefs() {
  showRefs(preference(refsKey()) ?? !compactHistory?.matches)
}
function showRefs(open) {
  $('log').classList.toggle('refs-hidden', !open)
  $('toggleRefs').setAttribute('aria-expanded', String(open))
}
$('toggleRefs').onclick = () => {
  $('log').classList.remove('detail-only')
  const open = $('log').classList.contains('refs-hidden')
  preference(refsKey(), open)
  showRefs(open)
}
compactHistory?.addEventListener?.('change', restoreRefs)

const workOptions = ['byDirectory', 'byModule', 'showIgnored']
function restoreViewPreferences(snapshot) {
  preferencesReady = true
  $('settings').disabled = false
  installPreferences(snapshot, request, () => notify('无法读写偏好设置，重启后可能无法恢复。请检查 ~/.config/git-dock/preferences.json。', true))
  installSplitters()
  restoreRefs()
  for (const id of workOptions) {
    $(id).onchange = () => {
      preference('work.' + id, $(id).checked)
      if (id === 'showIgnored') readIgnored()
      renderTree()
    }
  }
  applySettings()
}

function applySettings(changed) {
  if (state && changed?.has('startup') && preference('startup') === 'last') preference('tab', mode)
  const needs = key => !changed || changed.has(key)
  if (needs('diff.split') || needs('diff.wrap') || needs('diff.sync')) {
    wrap = preference('diff.wrap') ?? false
    sync = preference('diff.sync') ?? false
    split = preference('diff.split') ?? false
    refreshDiffViews()
  }
  if (workOptions.some(id => needs('work.' + id))) {
    for (const id of workOptions) $(id).checked = preference('work.' + id) ?? false
    if (state) {
      if (needs('work.showIgnored')) readIgnored()
      renderTree()
    }
  }
  for (const column of ['Author', 'Time', 'Hash']) {
    const key = 'log.show' + column
    if (needs(key)) $('timeline').classList.toggle('hide-' + column.toLowerCase(), preference(key) === false)
  }
  if (needs('log.showDetail')) {
    showDetail = preference('log.showDetail') ?? true
    pressed($('hideDetail'), showDetail)
    $('log').classList.remove('detail-only')
  }
  if (needs('log.grouping')) $('historyGrouping').value = preference('log.grouping') || 'module'
  const changeScope = needs('log.ref') && !logPath && ['HEAD', '--all'].includes(logRef)
  if (changeScope) logRef = defaultLogRef()
  if (needs('language')) language.apply()
  if (!state || mode !== 'log') return
  if (changeScope) selectLogRef(logRef)
  else if (needs('log.showDetail') && visibleCommits.has(activeCommit?.hash)) selectCommit(activeCommit)
  else if (needs('log.grouping') && activeDetail) historyFiles()
}

installSettings(() => ({ source: state, ready: preferencesReady }), applySettings)
$('findRef').oninput = renderRefs
$('findCommit').oninput = () => {
  logSeq++
  window.clearTimeout(searchTimer)
  drawLog({ instant: true, keepDetail: true })
  searchTimer = window.setTimeout(() => loadLog(true), 250)
}
$('author').onchange = $('period').onchange = () => loadLog()
$('hideDetail').onclick = () => {
  if ($('log').classList.contains('detail-only')) {
    $('log').classList.remove('detail-only')
    return
  }
  showDetail = !showDetail
  preference('log.showDetail', showDetail)
  pressed($('hideDetail'), showDetail)
  if (visibleCommits.has(activeCommit?.hash)) selectCommit(activeCommit)
}

let pressedCheck, resumeProbe
$('tree').addEventListener('pointerdown', event => {
  if (event.button === 0 && event.target.matches('input[type=checkbox]')) pressedCheck = event
})
function releaseCheck(event) {
  const press = pressedCheck
  if (!press || (event.type !== 'blur' && event.pointerId !== press.pointerId)) return
  // Checkbox activation (click/change) follows pointerup, before the next task.
  window.setTimeout(() => {
    if (pressedCheck !== press) return
    pressedCheck = null
    resumeProbe?.()
    resumeProbe = null
  }, 0)
}
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, releaseCheck, true)
window.addEventListener('blur', releaseCheck)

let probing = false
async function probe() {
  const source = state
  if (!source || editor || probing || pendingWrite() || dialogOpen() || document.hidden ||
      !$('fileMenu').hidden || !$('commitMenu').hidden || !$('branchMenu').hidden) return
  probing = true
  try {
    const { changed } = await api('probe', { fingerprint: source.fingerprint })
    if (!changed || state !== source || pendingWrite() || dialogOpen()) return
    const next = await api('state')
    if (pressedCheck) await new Promise(resolve => { resumeProbe = resolve })
    if (!editor && source === state && !pendingWrite() && !dialogOpen()) {
      if (source.head === next.head && source.branch === next.branch) applyState(next, { source })
      else applyState(next)
    }
  } catch (err) {
    if (state !== source) return
    if (err.expired && canReconnect()) return refresh({ renew: true })
    notify(err.message, true)
  } finally { probing = false }
}
window.setInterval(probe, 5000)
window.addEventListener('focus', () => {
  if (mode === 'work') return probe()
  if (state && !editor && !pendingWrite() && !dialogOpen()) refresh()
})
window.addEventListener('beforeunload', event => {
  if (!editor?.dirty) return
  event.preventDefault()
  event.returnValue = true
})
document.addEventListener('keydown', event => {
  if (!state || event.isComposing || event.repeat || $('updateDialog').open || $('settingsDialog').open) return
  if ($('dialog').open) {
    if (event.key === 'Escape' && $('dialog').classList.contains('floating')) $('dialog').close()
    return
  }
  const key = event.key.toLowerCase()
  const command = event.ctrlKey || event.metaKey
  const viewer = mode === 'work' ? $('workDiff') : mode === 'log' && !$('inspect').hidden ? $('historyDiff') : null
  const compact = mode === 'work' ? narrow?.matches : compactHistory?.matches
  if (event.defaultPrevented) return
  if (editor && mode === 'work' && command && key === 's' && !event.shiftKey && !event.altKey) {
    editor.submit.click()
  } else if (viewer && key === 'f7' && !command && !event.altKey) {
    const action = viewer.querySelector(event.shiftKey ? '.prev-hunk' : '.next-hunk')
    if (!action || action.closest('[hidden]') || (compact && !viewer.classList.contains('maximized'))) return
    action.click()
  } else if (viewer && (key === 'escape' || (command && key === 'f' && !event.shiftKey && !event.altKey))) {
    const action = viewer.querySelector(key === 'escape' ? '.diff-find-close' : '.diff-find')
    if (!viewer.contains(event.target) && event.target.closest?.('input, textarea, select, [contenteditable]')) return
    if (action && !action.closest('[hidden]')) {
      if (compact && key !== 'escape') maximize(viewer, true)
      action.click()
    } else if (key === 'escape' && viewer.classList.contains('maximized')) {
      maximize(viewer, false)
      $(mode === 'work' ? 'tree' : 'historyFiles').querySelector('.active button, button.active')?.focus()
    } else if (key === 'escape' && $('log').classList.contains('detail-only')) $('log').classList.remove('detail-only')
    else return
  } else if (command && key === 'k' && !event.shiftKey) {
    tab('work')
    showComposer(true)
    $('message').focus()
  } else if (command && key === 'k' && event.shiftKey) $('push').click()
  else if (command && key === 't') $('update').click()
  else if (event.altKey && event.code === 'Digit9') tab('log')
  else if (event.altKey && event.code === 'KeyB') $('branch').click()
  else return
  event.preventDefault()
})
let translateUpdates
function changeLanguage() {
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n)
  for (const node of document.querySelectorAll('[data-placeholder]')) {
    node.placeholder = t(node.dataset.placeholder)
    node.setAttribute('aria-label', node.placeholder)
  }
  for (const node of document.querySelectorAll('[data-label]')) node.setAttribute('aria-label', t(node.dataset.label))
  for (const node of document.querySelectorAll('[data-hint]')) setTip(node, t(node.dataset.hint))
  translateUpdates?.()
  const mac = navigator.platform.includes('Mac')
  $('commit').setAttribute('aria-keyshortcuts', mac ? 'Meta+Enter' : 'Control+Enter')
  setTip($('commit'), t('提交勾选的文件') + (mac ? ' · ⌘ Enter' : ' · Ctrl Enter'))
  for (const option of $('period').options) if (option.value) option.text = t('近 {0} 天', option.value)
  $('author').options[0].text = t('所有作者')
  if (notice) $('toast').firstElementChild.textContent = notice()
  if (!state) {
    if (startChoices) showStart(startChoices, !$('reconnect').hidden)
    else $('status').textContent = t('正在读取工作区…')
    if (startError) $('startError').textContent = localMessage(startError)
    return
  }
  editor?.translateControls()
  renderState()
  if (mode === 'log') drawLog()
  if (mode === 'shelf' || mode === 'stash') organizer.showSaved(mode, true)
}

installTips()
const systemLight = window.matchMedia?.('(prefers-color-scheme: light)')
let hostTheme
function setTheme(theme) {
  if (theme === 'dark' || theme === 'light') hostTheme = theme
  document.documentElement.dataset.theme = hostTheme || (systemLight?.matches ? 'light' : 'dark')
}
systemLight?.addEventListener?.('change', () => setTheme())
setTheme()
const language = initLanguage(changeLanguage)
const { request, reconnect, openLink } = connect(language.setHostLocale, setTheme)
$('githubLink').onclick = async event => {
  const { href } = event.currentTarget
  const opening = openLink(href)
  if (!opening) return
  event.preventDefault()
  if (!await opening) notify(['无法打开链接，请手动访问：', href], true)
}
refresh()
