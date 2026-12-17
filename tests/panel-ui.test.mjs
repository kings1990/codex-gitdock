import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { panelClient } from './panel-client.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { panelResource, resource } from '../plugins/git-dock/panel.mjs'
import { conflictBlocks, createActivity } from '../plugins/git-dock/ui/extras.mjs'
import { codeView, parsePatch, createDiffSearch, createReviewTree } from '../plugins/git-dock/ui/view.mjs'

function panel(t, html = '') {
  const { window } = new JSDOM(html)
  Object.assign(globalThis, { window, document: window.document })
  t.after(() => { window.close(); delete globalThis.document; delete globalThis.window })
  return window
}

test('Group committed files by nearest module and compact directory while preserving paths and status', t => {
  panel(t, '<div id="tree"></div><button id="fold"></button>')
  const tree = document.getElementById('tree')
  const fold = document.getElementById('fold')
  const files = [
    { path: 'services/billing/src/main/java/com/app/Api.java', status: 'M' },
    { path: 'services/billing/src/main/java/com/app/support/Api.java', status: 'A' },
    { path: 'services/billing/src/main/resources/mapper/Bill.xml', status: 'D' }
  ]
  const render = createReviewTree(tree, fold, () => {})
  render(files, 'module', 'repo', ['.', 'services', 'services/billing'])
  const summary = tree.querySelector('.module > summary')
  assert.equal(summary.querySelector('span').textContent, 'billing')
  assert.match(summary.querySelector('small').textContent, /3/)
  assert.equal(summary.lastChild.textContent, 'services/billing')
  assert.deepEqual([...tree.querySelectorAll('.folder > summary span')].map(n => n.textContent),
    ['src/main', 'java/com/app', 'support', 'resources/mapper'])
  assert.equal(tree.querySelector('.badge.del').closest('button').title, files[2].path)
  assert.equal(tree.querySelector('.badge.mod').closest('button').querySelector('.filename').textContent, 'Api.java')
  assert.equal(tree.querySelector('.badge.new').closest('button').title, files[1].path)
  fold.click()
  assert.equal(tree.querySelector('details[open]'), null)
  fold.click()
  assert.equal(tree.querySelector('details:not([open])'), null)
  render(files, 'module', 'repo', [])
  assert.equal(tree.querySelector('.module'), null)
  assert.equal(tree.querySelector('.folder > summary span').textContent, 'services/billing/src/main')
  render(files, 'flat', 'repo')
  assert.ok(fold.disabled)
  assert.equal(tree.querySelector('details'), null)
  assert.equal(tree.querySelector('.directory').textContent, 'services/billing/src/main/java/com/app')
})

test('Keep commands and cancellation bound to the displayed job without retargeting after completion', async t => {
  panel(t, '<button id="activity"></button><button id="stopJob"></button><span id="phase"></span>')
  const cancels = [], finish = [], polls = []
  window.setInterval = cb => polls.push(cb)
  const request = async (op, { repoId, job }) => {
    if (op === 'job') return { cancellable: true, commands: [{ verb: 'fetch-' + repoId }] }
    if (op === 'cancel') { cancels.push([repoId, job]); return { cancelled: true } }
    return new Promise(resolve => { finish[repoId] = () => resolve({}) })
  }
  const activity = createActivity({ request })
  const tasks = [0, 1].map(repoId => ({ source: { repoId, name: 'repo-' + repoId }, status: 'fetch', start: Date.now() }))
  const runs = tasks.map(task => activity.run(task, 'fetch', {}))
  activity.show(tasks[0])
  await polls[0]()
  await polls[1]()
  const stop = document.getElementById('stopJob')
  assert.equal(document.getElementById('phase').textContent, 'git fetch-0')
  assert.equal(stop.hidden, false)
  await stop.onclick()
  assert.deepEqual(cancels, [[0, tasks[0].item.job]])
  finish[0]()
  await runs[0]
  assert.ok(stop.hidden)
  assert.equal(stop.onclick, null)
  activity.show(tasks[1])
  assert.equal(document.getElementById('phase').textContent, 'git fetch-1')
  assert.equal(stop.hidden, false)
  finish[1]()
  await runs[1]
  assert.ok(stop.hidden)
})

test('Preserve source text and search offsets in inline diffs and restore highlighting when search closes', t => {
  const w = panel(t)
  for (const split of [false, true]) {
    const { lines } = parsePatch('@@ -1 +1 @@\n-const x = "🍎";\n+const x = "🍊";\n')
    const { content, sources } = codeView(lines, split)
    const search = createDiffSearch()
    document.body.replaceChildren(search.button, search.bar, content)
    search.attach(sources)
    const source = content.querySelector('.add .source')
    assert.equal(source.querySelector('.inline-change').textContent, '🍊')
    search.button.click()
    const input = search.bar.querySelector('input')
    input.value = 'x = "🍊"'
    input.dispatchEvent(new w.Event('input'))
    assert.equal(source.querySelector('mark.current').textContent, input.value)
    assert.equal(source.textContent, 'const x = "🍊";')
    search.bar.querySelector('.diff-find-close').click()
    assert.equal(source.textContent, 'const x = "🍊";')
    assert.equal(source.querySelector('.inline-change').textContent, '🍊')
  }
})

test('Avoid pulling the longer pane back when synchronizing horizontal scrolling', t => {
  const w = panel(t)
  const { lines } = parsePatch('@@ -1 +1 @@\n-abc\n+xyz\n')
  const { content } = codeView(lines, true)
  const [left, right] = content.querySelectorAll('.column')
  for (const [column, width] of [[left, 700], [right, 400]]) {
    Object.defineProperties(column, { scrollWidth: { value: width }, clientWidth: { value: 300 } })
  }
  content.classList.add('sync')
  left.scrollLeft = 250
  left.dispatchEvent(new w.Event('scroll'))
  assert.equal(right.scrollLeft, 100)
  right.dispatchEvent(new w.Event('scroll'))
  assert.equal(left.scrollLeft, 250)
  right.scrollLeft = 50
  right.dispatchEvent(new w.Event('scroll'))
  assert.equal(left.scrollLeft, 50)
})

async function openPanel(t, call, { raw = false, session = 'example', storage, openLink } = {}) {
  const { text } = await panelResource(resource.uri)
  const { window: w } = new JSDOM(text, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(win) {
      win.HTMLDialogElement.prototype.showModal = function () { this.open = true }
      win.HTMLDialogElement.prototype.close = function () { this.open = false }
      if (storage) Object.defineProperty(win, 'localStorage', { value: storage })
      const parent = {
        async postMessage({ method, id, params }) {
          const reply = payload => win.dispatchEvent(new win.MessageEvent('message', {
            source: parent, origin: 'https://host.example', data: { jsonrpc: '2.0', ...payload }
          }))
          if (method === 'ui/initialize') {
            const hostCapabilities = openLink ? { openLinks: {} } : {}
            reply({ id, result: { hostContext: { locale: 'zh' }, hostCapabilities } })
          } else if (method === 'ui/open-link') reply({ id, result: openLink(params.url) })
          else if (method === 'ui/notifications/initialized') {
            reply({ method: 'ui/notifications/tool-result', params: { _meta: { 'git-dock/session': session } } })
          } else {
            try {
              const result = raw ? await call(params) : { _meta: { gitDock: await call(params.arguments) } }
              reply({ id, result })
            } catch (error) { reply({ id, error: { message: error.message } }) }
          }
        }
      }
      Object.defineProperty(win, 'parent', { value: parent })
    }
  })
  t.after(async () => {
    // JSDOM queues details toggle events even if the window closes first.
    await delay(0)
    w.close()
  })
  const $ = id => w.document.getElementById(id)
  async function wait(check) {
    for (let i = 0; i < 150 && !check(); i++) await delay(15)
    assert.ok(check(), String(check))
  }
  return { w, $, wait }
}

function editSettings($, section, change) {
  $($('start').hidden ? 'settings' : 'startSettings').click()
  assert.ok($('settingsDialog').open)
  $(section + 'SettingsTab').click()
  change($('settingsForm').elements)
  $('saveSettings').click()
  assert.ok(!$('settingsDialog').open)
}

const expired = {
  isError: true, content: [{ text: '面板会话无效，请在当前会话中重新打开 GitDock。' }],
  _meta: { 'git-dock/sessionExpired': true }
}
const authorized = session => ({ _meta: { 'git-dock/session': session } })
const panelResult = gitDock => ({ _meta: { gitDock } })

test('Restore commit drafts by worktree and branch without an opt-in after reopening', async t => {
  const { window } = new JSDOM('', { url: 'https://panel.example/' })
  t.after(() => window.close())
  const storage = window.localStorage
  async function reopen(root, branch) {
    const repo = { id: 0, name: 'demo', root }
    const { w, $, wait } = await openPanel(t, () => ({
      ...repo, repoId: 0, repositories: [repo], revision: 'test', branch, head: 'abc',
      files: [], remotes: [], lists: [], refs: []
    }), { storage })
    await wait(() => $('branch').textContent === branch)
    return { message: $('message'), edit(value) {
      $('message').value = value
      $('message').dispatchEvent(new w.Event('input'))
    } }
  }
  const first = await reopen('/demo', 'main')
  first.edit('work in progress')
  assert.equal((await reopen('/demo', 'topic')).message.value, '')
  assert.equal((await reopen('/other', 'main')).message.value, '')
  const restored = await reopen('/demo', 'main')
  assert.equal(restored.message.value, 'work in progress')
  restored.edit('')
  assert.equal((await reopen('/demo', 'main')).message.value, '')
})

test('Restore display preferences and drafts after restarting the server with an opaque panel origin', async t => {
  const home = mkdtempSync(join(tmpdir(), 'dock-preferences-'))
  const root = join(home, 'repo')
  mkdirSync(join(root, 'src'), { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  git('init', '-b', 'main')
  const sample = join(root, 'src/sample')
  writeFileSync(sample, 'old\n')
  git('add', '.')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-m', 'initial')
  writeFileSync(sample, 'new\n')
  writeFileSync(join(root, '.git/info/exclude'), '*.tmp\n')
  writeFileSync(join(root, 'ignored.tmp'), 'ignored')
  let client
  t.after(async () => {
    await client?.close()
    rmSync(home, { recursive: true, force: true })
  })
  async function launch() {
    const server = client = panelClient(home, root)
    const session = (await server.call({ name: 'open_git_dock', arguments: {} }))._meta['git-dock/session']
    const saved = {}
    const panel = await openPanel(t, async params => {
      const response = await server.call(params)
      if (params.arguments.op === 'preferences') {
        if (response.isError) saved.error = response.content[0].text
        else Object.assign(saved, params.arguments.data.changes)
      }
      return response
    }, { raw: true, session })
    panel.$('dialog').showModal = function () { this.open = true }
    panel.$('dialog').close = function () { this.open = false }
    await panel.wait(() => panel.$('workDiff').querySelector('.code'))
    return { ...panel, saved }
  }
  const first = await launch()
  const { w, $, wait } = first
  assert.equal(w.location.origin, 'null')
  assert.throws(() => w.localStorage.getItem('example'))
  for (const id of ['byDirectory', 'byModule', 'showIgnored']) $(id).click()
  await wait(() => $('tree').textContent.includes('ignored.tmp'))
  $('tree').querySelector('.file-row input').click()
  $('message').value = 'draft after restart'
  $('message').dispatchEvent(new w.Event('input'))
  $('workDiff').querySelector('.diff-modes button:last-child').click()
  editSettings($, 'diff', fields => {
    fields['diff.sync'].click()
    fields['diff.wrap'].click()
    assert.ok(fields['diff.sync'].disabled)
  })
  $('tree').querySelector('.folder summary').click()
  assert.equal($('tree').querySelector('.folder').open, false)
  await wait(() => first.saved.folds?.length || first.saved.error)
  assert.equal(first.saved.error, undefined)
  $('filter').value = 'sample'
  $('filter').dispatchEvent(new w.Event('input'))
  assert.ok($('tree').querySelector('.folder').open)
  editSettings($, 'general', fields => { fields.language.value = 'en' })
  $('branch').click()
  $('body').querySelector('.ref-star').click()
  $('back').click()
  const divider = $('work').querySelector('[role=separator]')
  divider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight' }))
  const width = divider.getAttribute('aria-valuenow')
  $('logTab').click()
  await wait(() => $('historyFiles').querySelector('button'))
  $('historyGrouping').value = 'flat'
  $('historyGrouping').dispatchEvent(new w.Event('change'))
  $('historyPreview').click()
  await wait(() => $('historyDiff').querySelector('.code'))
  $('detailResize').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp' }))
  $('toggleRefs').click()
  editSettings($, 'log', fields => fields['log.showAuthor'].click())
  $('hideDetail').click()
  let closed = false
  const send = w.parent.postMessage
  w.parent.postMessage = message => {
    if (message.id === 'teardown') closed = true
    else return send(message)
  }
  w.dispatchEvent(new w.MessageEvent('message', {
    source: w.parent, origin: 'https://host.example',
    data: { jsonrpc: '2.0', method: 'ui/resource-teardown', id: 'teardown' }
  }))
  await wait(() => closed)
  assert.equal(first.saved['log.showDetail'], false)
  w.close()
  await client.close()

  const second = await launch()
  const get = second.$
  await second.wait(() => get('timeline').querySelector('.log-row'))
  assert.equal(get('log').hidden, false)
  assert.equal(get('toggleRefs').getAttribute('aria-expanded'), 'false')
  assert.ok(get('timeline').classList.contains('hide-author'))
  assert.equal(get('inspect').hidden, true)
  get('hideDetail').click()
  await second.wait(() => get('historyDiff').querySelector('.code.split'))
  assert.equal(get('historyGrouping').value, 'flat')
  assert.equal(get('detailResize').getAttribute('aria-valuenow'), '50')
  assert.equal(get('language').value, 'en')
  assert.equal(get('work').querySelector('[role=separator]').getAttribute('aria-valuenow'), width)
  get('workTab').click()
  for (const id of ['byDirectory', 'byModule', 'showIgnored']) assert.ok(get(id).checked)
  await second.wait(() => get('tree').textContent.includes('ignored.tmp'))
  assert.equal(get('tree').querySelector('.folder').open, false)
  assert.ok(get('workDiff').querySelector('.code.split.wrap.sync'))
  assert.equal(get('message').value, 'draft after restart')
  assert.equal(get('filter').value, '')
  assert.equal(get('amendQuick').checked, false)
  assert.equal(get('tree').querySelector('input:checked'), null)
  get('branch').click()
  assert.ok(get('body').querySelector('.ref-star[aria-pressed=true]'))
  get('back').click()
  get('collapse').click()
  get('collapse').click()
  await second.wait(() => second.saved.folds?.length === 0)
})

test('Stage settings until confirmed, keep updates per worktree and allow a one-time override', async t => {
  const repositories = ['one', 'two'].map((name, id) => ({ id, root: '/' + name, name }))
  const writes = [], logs = [], updates = []
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repositories[data.repoId], repositories, repoId: data.repoId, revision: 'rev' + data.repoId,
      branch: 'main', head: 'abc', remotes: [{ name: 'origin' }], remote: 'origin', upstream: 'origin/main',
      files: [], lists: [], refs: [], preferences: { global: { startup: 'log', tab: 'work' }, repository: { draft: 'keep' } }
    }
    if (op === 'log') { logs.push(data.ref); return { rows: [] } }
    if (op === 'preferences') { writes.push(data); return { saved: true } }
    if (op === 'update') { updates.push(data.mode); return { notice: 'ok' } }
    if (op === 'pluginUpdate') return { local: true }
    throw Error(op)
  })
  await wait(() => logs.length)
  assert.equal(logs[0], 'HEAD')
  assert.equal(w.document.querySelector('header .actions').lastElementChild, $('settings'))
  assert.equal($('language').closest('dialog'), $('settingsDialog'))
  const fields = $('settingsForm').elements
  $('settings').click()
  $('language').value = 'en'
  $('generalSettingsTab').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  assert.equal(w.document.activeElement, $('workSettingsTab'))
  assert.equal($('workSettings').hidden, false)
  assert.ok($('generalSettings').hidden)
  fields['work.byDirectory'].click()
  $('gitSettingsTab').click()
  fields.update.value = 'rebase'
  $('cancelSettings').click()
  assert.equal(w.document.documentElement.lang, 'zh-CN')
  assert.ok(!$('byDirectory').checked)
  assert.equal(writes.length, 0)
  $('settings').click()
  assert.equal(fields.language.value, 'auto')
  assert.equal(fields.update.value, 'ff')
  $('workSettingsTab').click()
  fields['work.byDirectory'].click()
  $('logSettingsTab').click()
  fields['log.ref'].value = '--all'
  fields['log.showTime'].click()
  fields['log.showDetail'].click()
  fields['log.grouping'].value = 'flat'
  $('gitSettingsTab').click()
  assert.equal($('settingsRepo').textContent, 'one')
  fields.update.value = 'merge'
  $('saveSettings').click()
  await wait(() => writes.length === 2 && logs.at(-1) === '--all')
  assert.equal(writes.find(d => d.revision === 'rev0').changes.update, 'merge')
  assert.ok(writes.find(d => !d.revision).changes['work.byDirectory'])
  assert.ok($('byDirectory').checked)
  assert.ok($('timeline').classList.contains('hide-time'))
  assert.equal($('hideDetail').getAttribute('aria-pressed'), 'false')
  assert.equal($('historyGrouping').value, 'flat')
  $('refs').querySelector('button').click()
  await wait(() => logs.at(-1) === 'HEAD')
  $('update').click()
  assert.equal($('updateMode').value, 'merge')
  assert.doesNotMatch($('body').textContent, /记住此仓库/)
  $('updateMode').value = 'ff'
  $('updateMode').onchange()
  $('ok').click()
  await wait(() => updates.length && !$('update').disabled)
  assert.deepEqual(updates, ['ff'])
  $('update').click()
  assert.equal($('updateMode').value, 'merge')
  $('back').click()
  async function switchRepo(id) {
    $('repository').value = String(id)
    $('repository').onchange()
    await wait(() => $('repository').value === String(id) && !$('update').disabled)
  }
  await switchRepo(1)
  await wait(() => logs.at(-1) === '--all')
  $('update').click()
  assert.equal($('updateMode').value, 'ff')
  $('back').click()
  await switchRepo(0)
  $('settings').click()
  $('resetSettings').click()
  assert.equal(fields.update.value, 'ff')
  $('closeSettings').click()
  editSettings($, 'git', fields => {
    assert.equal(fields.update.value, 'merge')
    $('resetSettings').click()
  })
  await wait(() => logs.at(-1) === 'HEAD')
  assert.equal($('message').value, 'keep')
  assert.ok(!$('byDirectory').checked && !$('timeline').classList.contains('hide-time'))
  assert.equal($('hideDetail').getAttribute('aria-pressed'), 'true')
  const reset = writes.find(d => d.changes.startup === 'last')
  assert.equal(reset.changes.tab, 'log')
  assert.ok(!writes.some(d => 'draft' in d.changes || 'stars' in d.changes))
})

test('Migrate legacy settings when missing and prefer saved defaults over stale local data', async t => {
  const old = new JSDOM('', { url: 'https://panel.example/' })
  t.after(() => old.window.close())
  const storage = old.window.localStorage
  storage.setItem('git-desk.language', 'en')
  storage.setItem('git-dock.diff.wrap', '1')
  storage.setItem('git-dock.log.showHash', 'off')
  storage.setItem('git-dock.update./demo', 'rebase')
  storage.setItem('git-dock.draft.["/demo","main"]', 'stale draft')
  const saved = {}
  const repo = { id: 0, name: 'demo', root: '/demo' }
  const { $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'preferences') {
      Object.assign(saved, data.changes)
      return { saved: true }
    }
    if (op === 'state') return {
      ...repo, repoId: 0, repositories: [repo], revision: 'test', branch: 'main', head: 'abc',
      files: [], remotes: [{ name: 'origin' }], remote: 'origin', upstream: 'origin/main', lists: [], refs: [],
      preferences: { global: { language: 'auto' }, repository: { draft: '' } }
    }
    throw new Error(op)
  }, { storage })
  $('dialog').showModal = function () { this.open = true }
  await wait(() => !$('update').disabled)
  $('update').click()
  assert.equal($('updateMode').value, 'rebase')
  assert.equal($('language').value, 'auto')
  assert.ok($('timeline').classList.contains('hide-hash'))
  assert.equal($('message').value, '')
  await wait(() => saved.update === 'rebase' && saved['diff.wrap'] && saved['log.showHash'] === false)
  assert.ok(!('draft' in saved) && !('language' in saved))
})

test('Keep the active preview and keyboard focus through log search and virtual scrolling', async t => {
  const repo = { id: 0, root: '/demo', name: 'demo' }
  const rows = Array.from({ length: 130 }, (_, i) => ({
    hash: i.toString(16).padStart(40, '0'), subject: 'topic ' + i, author: 'Dev',
    date: '2026-01-01T00:00:00Z', parents: [], refs: ''
  }))
  const details = []
  let finishSearch
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repo, repositories: [repo], repoId: 0, revision: 'rev', branch: 'main', head: rows[0].hash,
      files: [], lists: [], refs: [], remotes: []
    }
    if (op === 'log') {
      if (!data.query) return { rows }
      return new Promise(resolve => { finishSearch = resolve })
    }
    if (op === 'detail') {
      details.push(data.hash)
      return { message: data.hash, files: [{ path: 'sample', status: 'M' }] }
    }
    if (op === 'moduleRoots') return { roots: [] }
    if (op === 'diff') return { patch: '@@ -1 +1 @@\n-old\n+new\n' }
    throw new Error(op)
  })
  const key = (node, key, options) => node.dispatchEvent(new w.KeyboardEvent('keydown',
    { key, bubbles: true, cancelable: true, ...options }))
  const timeline = $('timeline')
  const current = () => timeline.querySelector('[aria-current]')
  const focused = () => w.document.activeElement
  const selected = () => [...timeline.querySelectorAll('[aria-pressed=true]')].map(row => row.value)
  await wait(() => $('branch').textContent === 'main')
  $('logTab').click()
  await wait(() => $('historyFiles').querySelector('button'))
  assert.ok(timeline.querySelectorAll('.log-row').length < rows.length)
  $('historyPreview').click()
  await wait(() => $('historyDiff').querySelector('.code'))
  const code = $('historyDiff').querySelector('.code')
  code.scrollTop = 60
  current().click()
  assert.equal($('historyDiff').querySelector('.code'), code)
  assert.equal(code.scrollTop, 60)
  assert.deepEqual(details, [rows[0].hash])

  current().focus()
  $('hideDetail').click()
  key(focused(), 'ArrowDown')
  assert.ok($('inspect').hidden)
  assert.deepEqual(details, [rows[0].hash])
  $('hideDetail').click()
  await wait(() => $('meta').textContent.includes(rows[1].hash))
  const beforeRepeat = details.length
  for (let i = 0; i < 4; i++) key(focused(), 'ArrowDown', { repeat: true })
  assert.equal(focused().value, rows[5].hash)
  await wait(() => $('meta').textContent.includes(rows[5].hash))
  assert.deepEqual(details.slice(beforeRepeat), [rows[5].hash])

  key(focused(), 'End')
  assert.equal(focused(), current())
  assert.equal(focused().value, rows.at(-1).hash)
  key(focused(), 'ArrowDown')
  assert.deepEqual(selected(), [rows.at(-1).hash])
  key(focused(), 'ArrowUp', { shiftKey: true })
  assert.deepEqual(selected(), rows.slice(-2).map(row => row.hash))
  assert.equal($('compareCommits').disabled, false)
  timeline.scrollTop -= 38 * 2
  timeline.dispatchEvent(new w.Event('scroll'))
  assert.equal(focused(), current())
  key(focused(), 'ArrowDown', { shiftKey: true })
  assert.deepEqual(selected(), [rows.at(-1).hash])
  key(focused(), 'Home')
  assert.equal(focused().value, rows[0].hash)
  await wait(() => $('historyDiff').querySelector('.code'))
  const preview = $('historyDiff').querySelector('.code')
  const reads = details.length
  const search = $('findCommit')
  search.focus()
  search.value = 'topic 0'
  search.oninput()
  assert.equal(focused(), search)
  key(search, 'ArrowDown')
  assert.equal(focused(), current())
  await wait(() => finishSearch)
  assert.equal(focused(), current())
  finishSearch({ rows: [rows[0], rows[100]] })
  await wait(() => timeline.querySelectorAll('.log-row').length === 2)
  assert.equal(focused(), current())
  assert.equal($('historyDiff').querySelector('.code'), preview)
  assert.equal(details.length, reads)
  key(focused(), 'ArrowDown')
  assert.deepEqual(selected(), [rows[100].hash])
  await wait(() => $('meta').textContent.includes(rows[100].hash))
})

test('Generate editable messages in the background, protecting drafts and rejecting stale replies', async t => {
  const repositories = [{ id: 0, root: '/sample', name: 'sample' }]
  const calls = []
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repositories[0], repositories, repoId: 0, revision: 'rev', branch: 'main', head: 'head',
      files: ['one', 'two'].map(path => ({ path, status: '.M', stamp: path })), lists: [], refs: [], remotes: []
    }
    if (op === 'diff') return { patch: '', layer: 'all' }
    if (op === 'generateCommitMessage') return new Promise((resolve, reject) => calls.push({ data, resolve, reject }))
    throw new Error(op)
  })
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  await wait(() => $('tree').querySelector('input'))
  const generate = $('generateMessage'), message = $('message')
  const check = name => $('tree').querySelector('input[aria-label$=" ' + name + '"]').click()
  assert.ok(generate.disabled)
  check('one')
  assert.match(generate.dataset.tip, /发送.*1.*Codex/)
  generate.click()
  assert.ok(!$('dialog').open)
  await wait(() => calls.length === 1)
  const { data } = calls[0]
  assert.ok(data.confirmed && data.revision === 'rev' && data.locale === 'zh-CN')
  assert.deepEqual(Array.from(data.files, f => f.path), ['one'])
  assert.ok(generate.disabled && !$('refresh').disabled && !$('dialog').open)
  calls[0].resolve({ message: 'fix: 修复问题' })
  await wait(() => message.value === 'fix: 修复问题')
  assert.equal($('commit').disabled, false)

  editSettings($, 'general', fields => { fields.language.value = 'en' })
  generate.click()
  await wait(() => calls.length === 2)
  assert.equal(calls[1].data.locale, 'en')
  assert.ok(!JSON.stringify(calls[1].data).includes(message.value))
  message.value = 'my draft'
  message.oninput()
  calls[1].resolve({ message: 'fix: proposed subject' })
  await wait(() => !$('messageSuggestion').hidden)
  assert.equal(message.value, 'my draft')
  $('applySuggestion').click()
  assert.equal(message.value, 'fix: proposed subject')

  generate.click()
  await wait(() => calls.length === 3)
  check('two')
  calls[2].resolve({ message: 'fix: stale' })
  await delay(10)
  assert.equal(message.value, 'fix: proposed subject')
  assert.ok($('messageSuggestion').hidden)
  $('filter').value = 'one'
  $('filter').oninput()
  assert.match(generate.dataset.tip, /hidden.*1/i)
  generate.click()
  assert.ok(!$('dialog').open)
  await wait(() => calls.length === 4)
  assert.deepEqual(Array.from(calls[3].data.files, f => f.path), ['one', 'two'])
  calls[3].reject(new Error('generation failed'))
  await wait(() => $('toast').textContent.includes('generation failed'))
  assert.ok(!generate.disabled && !$('commit').disabled)
  assert.equal(message.value, 'fix: proposed subject')
})

test('Keep inline amendment separate from drafts, stale loads and filtered selections', async t => {
  const repositories = [{ id: 0, root: '/sample', name: 'sample' }]
  const requests = [], writes = []
  let head = 'abc'
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repositories[0], repositories, repoId: 0, revision: head, branch: 'main', head,
      files: ['one', 'two'].map(path => ({ path, status: '.M', stamp: path })), lists: [], refs: [], remotes: []
    }
    if (op === 'diff') return { patch: '', layer: 'all' }
    if (op === 'detail') return new Promise(resolve => requests.push(resolve))
    if (op === 'amend') {
      writes.push(data)
      throw new Error('hook-rejected')
    }
    if (op === 'job') return { commands: [] }
    throw new Error(op)
  })
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  const amend = $('amendQuick')
  await wait(() => $('tree').querySelector('input'))
  $('tree').querySelector('[aria-label="选择 one"]').click()
  $('message').value = 'normal'
  $('message').oninput()
  amend.click()
  await wait(() => requests.length === 1)
  assert.ok($('commit').disabled)
  amend.click()
  amend.click()
  await wait(() => requests.length === 2)
  requests[1]({ message: 'latest', files: [] })
  await wait(() => $('message').value === 'latest')
  requests[0]({ message: 'obsolete', files: [] })
  await delay(0)
  assert.equal($('message').value, 'latest')
  $('filter').value = 'two'
  $('filter').oninput()
  $('commit').click()
  assert.ok($('dialog').open && $('body').textContent.includes('one'))
  assert.equal(writes.length, 0)
  $('ok').click()
  await wait(() => $('toast').textContent.includes('hook-rejected') && !amend.disabled)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].message, 'latest')
  assert.deepEqual(Array.from(writes[0].files, f => f.path), ['one'])
  assert.equal($('message').value, 'normal')
  amend.click()
  await wait(() => requests.length === 3)
  requests[2]({ message: 'original', files: [] })
  await wait(() => $('message').value === 'latest')
  head = 'def'
  $('refresh').click()
  await wait(() => !amend.checked && !$('refresh').disabled)
  assert.equal($('message').value, 'normal')
})

test('Accepting a conflict cannot consume an adjacent block with a partially edited marker', () => {
  const edited = '<<<<<<< HEAD\nleft\nmiddle\n'
  const block = '<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feature'
  const text = edited + block
  assert.deepEqual(conflictBlocks(text), [{ start: edited.length, end: text.length, left: 'ours\n', right: 'theirs\n' }])
  assert.deepEqual(conflictBlocks(block.replace('=======', '========')), [])
})

test('Resolve multiple conflict blocks inline and require a whole side for a binary conflict', async t => {
  const repositories = [{ id: 0, root: '/sample', name: 'sample' }]
  const block = '<<<<<<< HEAD\nleft\n||||||| base\nold\n=======\nright\n>>>>>>> topic\n'
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repositories[0], repositories, repoId: 0, revision: 'a', branch: 'main', head: 'abc',
      blocked: 'conflict', operation: 'rebase-merge', operationToken: 'id',
      files: ['a', 'b'].map(path => ({ path, status: 'UU', conflict: true, reason: '合并冲突', stamp: path })),
      lists: [], refs: [], remotes: []
    }
    if (op === 'conflict') return data.path === 'a'
      ? { ours: 'left\nmiddle\nleft\n', theirs: 'right\nmiddle\nright\n', base: 'old', work: block + 'middle\n' + block }
      : { ours: '', theirs: null, base: '', binary: true, work: '' }
    throw new Error(op)
  })
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  await wait(() => $('resolveConflicts'))
  $('resolveConflicts').click()
  await wait(() => $('nextBlock'))
  assert.match($('body').textContent, /新基线及已重放提交/)
  $('nextBlock').click()
  $('acceptRight').click()
  assert.equal($('mergedText').value, block + 'middle\nright\n')
  assert.ok($('ok').disabled)
  $('acceptLeft').click()
  assert.equal($('mergedText').value, 'left\nmiddle\nright\n')
  assert.ok(!$('ok').disabled)
  $('mergedText').value = '||||||| base\nleft\n'
  $('mergedText').oninput()
  assert.ok($('ok').disabled)
  assert.match($('body').textContent, /冲突标记/)
  $('conflictPath').value = 'b'
  $('conflictPath').onchange()
  await wait(() => $('resolution') && !$('resolution').querySelector('option[value=edit]'))
  assert.ok($('ok').disabled)
  $('resolution').value = 'theirs'
  $('resolution').onchange()
  assert.ok(!$('ok').disabled)
  assert.match($('body').textContent, /删除/)
})

test('Retry an expired panel only once, then let the user reconnect with a fresh credential', async t => {
  const old = '1'.repeat(64), fresh = '9af3'.repeat(16)
  const opens = [], reads = []
  const { w, $, wait } = await openPanel(t, ({ name, arguments: args }) => {
    if (name === 'open_git_dock') {
      opens.push(Object.keys(args))
      if (opens.length === 1) throw Error('host unavailable')
      return authorized(fresh)
    }
    if (args.op === 'state') reads.push(args.session)
    if (args.session !== fresh) return expired
    return panelResult({ choices: [{ name: 'demo', root: '/demo', id: 0 }] })
  }, { raw: true, session: old })
  await wait(() => !$('start').hidden)
  assert.equal(opens.length, 1)
  assert.ok(!$('reconnect').hidden && $('retry').hidden)
  assert.equal($('reconnect').textContent, '重新连接')
  editSettings($, 'general', fields => { fields.language.value = 'en' })
  assert.equal($('reconnect').textContent, 'Reconnect')
  $('reconnect').click()
  $('reconnect').click()
  await wait(() => $('choices').querySelector('button'))
  assert.deepEqual(opens, [[], []])
  assert.deepEqual(reads, [old, fresh])
  assert.ok($('reconnect').hidden && $('startError').hidden)
  assert.ok(!w.document.body.textContent.includes(fresh))
})

test('A missing initial credential allows a manual reconnect without a retry loop', async t => {
  let opens = 0
  const { $, wait } = await openPanel(t, ({ name }) => {
    if (name === 'open_git_dock') {
      opens++
      return authorized('a'.repeat(64))
    }
    return expired
  }, { raw: true, session: null })
  await wait(() => !$('reconnect').hidden)
  assert.equal(opens, 0)
  $('reconnect').click()
  await wait(() => !$('reconnect').disabled && !$('startError').hidden)
  assert.equal(opens, 1)
  assert.equal($('reconnect').hidden, false)
})

test('Do not reauthorize a rejected thread or a normal Git failure based on its text', async t => {
  let opens = 0
  const { $, wait } = await openPanel(t, ({ name }) => {
    if (name === 'open_git_dock') opens++
    return { isError: true, content: expired.content }
  }, { raw: true })
  await wait(() => !$('startError').hidden)
  assert.match($('startError').textContent, /面板会话无效/)
  assert.equal(opens, 0)
  assert.ok(!$('retry').hidden)
})

test('Ask again before selecting a repository in a new session and keep the original draft', async t => {
  const repo = { id: 0, name: 'demo', root: '/demo' }
  const fresh = 'f'.repeat(64)
  const choices = [], diffs = []
  const { w, $, wait } = await openPanel(t, ({ name, arguments: { session, op, data } }) => {
    if (name === 'open_git_dock') return authorized(fresh)
    if (op === 'probe') return expired
    if (op === 'state') return panelResult({ choices: [{ ...repo, id: session === fresh ? 1 : 0 }] })
    if (op === 'select') choices.push([session, data.choice])
    if (op === 'diff') {
      diffs.push(session)
      return panelResult({ patch: '@@ -1 +1 @@\n-old\n+new\n', layer: 'all' })
    }
    return panelResult({
      ...repo, repoId: 0, repositories: [repo], revision: 'test', branch: 'main', head: 'abc',
      files: [{ path: 'sample', status: '.M', stamp: '1' }], remotes: [], lists: [], refs: []
    })
  }, { raw: true })
  const select = () => $('choices').querySelector('button')
  await wait(select)
  select().click()
  await wait(() => $('workDiff').querySelector('.diff-modes'))
  $('message').value = 'draft'
  w.dispatchEvent(new w.Event('focus'))
  await wait(select)
  assert.equal($('work').hidden, true)
  assert.deepEqual(choices, [['example', 0]])
  select().click()
  await wait(() => !$('work').hidden)
  assert.deepEqual(choices, [['example', 0], [fresh, 1]])
  assert.deepEqual(diffs, ['example', fresh])
  assert.equal($('message').value, 'draft')
})

test('Recover an open panel after a service restart without replaying a commit', async t => {
  const repo = { id: 0, name: 'demo', root: '/demo' }
  const fresh = '3'.repeat(64)
  let commits = 0, opens = 0
  const { w, $, wait } = await openPanel(t, ({ name, arguments: { op, session } }) => {
    if (name === 'open_git_dock') {
      opens++
      return authorized(fresh)
    }
    if (op === 'commit') commits++
    if (commits && session !== fresh) return expired
    if (op === 'state') return panelResult({
      ...repo, repoId: 0, repositories: [repo], revision: 'test', branch: 'main', head: 'abc',
      files: session === fresh ? [] : [{ path: 'sample', status: '.M', stamp: '1' }],
      remotes: [], lists: [], refs: []
    })
    return panelResult({ patch: '', layer: 'all' })
  }, { raw: true })
  await wait(() => $('tree').querySelector('.file-row input'))
  $('tree').querySelector('.file-row input').click()
  $('message').value = 'keep draft'
  $('message').dispatchEvent(new w.Event('input'))
  $('commit').click()
  await wait(() => commits && $('total').textContent === '0')
  assert.doesNotMatch($('toast').textContent, /请在当前会话中重新打开/)
  assert.equal(opens, 1)
  assert.equal(commits, 1)
  assert.equal($('message').value, 'keep draft')
})

test('Copy absolute paths and errors through the panel, falling back to browser and manual copy', async t => {
  const repo = { id: 0, name: 'demo', root: '/work trees/demo' }
  const paths = ['目录/文件 名.txt', 'src/<code>.js']
  const absolute = ['/work trees/demo/目录/文件 名.txt', '/work trees/demo/src/<code>.js']
  const copies = [], browser = []
  let available = true, failRefresh = false
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') {
      if (failRefresh) throw Error('read-error')
      return {
        ...repo, repoId: 0, repositories: [repo], revision: 'test', branch: 'main', head: 'abc',
        files: paths.map(path => ({ path, status: '.M', stamp: path })), remotes: [], lists: [], refs: []
      }
    }
    if (op === 'diff') return { patch: '@@ -1 +1 @@\n-old\n+new\n', layer: 'all' }
    if (op === 'copyText') {
      copies.push(data.text)
      return { copied: available }
    }
    throw Error(op)
  })
  const copy = () => $('workDiff').querySelector('[aria-label="复制路径"]')
  await wait(copy)
  copy().click()
  await wait(() => $('toast').firstElementChild.textContent === '已复制')
  assert.deepEqual(copies, [absolute[0]])

  $('tree').querySelector('summary input').click()
  $('tree').querySelector('.file-row button').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true }))
  $('fileMenu').querySelector('[data-action="copy"]').click()
  await wait(() => copies.length === 2)
  assert.equal(copies[1], absolute.join('\n'))

  available = false
  w.navigator.clipboard = { writeText: async text => browser.push(text) }
  copy().click()
  await wait(() => browser.length === 1)
  assert.equal(browser[0], absolute[0])
  w.navigator.clipboard.writeText = async () => { throw Error('denied') }
  copy().click()
  await wait(() => $('toast').querySelector('textarea'))
  const field = $('toast').querySelector('textarea')
  assert.ok(field.readOnly && $('copyError').hidden)
  assert.equal(field.value.slice(field.selectionStart, field.selectionEnd), absolute[0])

  available = true
  failRefresh = true
  $('refresh').click()
  await wait(() => !$('copyError').hidden)
  $('copyError').click()
  await wait(() => $('copyError').dataset.tip === '已复制')
  assert.equal(copies.at(-1), 'read-error')
  assert.equal($('toast').firstElementChild.textContent, 'read-error')
})

test('Keep the first checkbox click intact when focus checks for external changes', async t => {
  const repo = { id: 0, name: 'demo', root: '/demo' }
  const files = [{ path: 'sample', status: '.M', stamp: '1' }]
  let reads = 0, probes = 0
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') {
      reads++
      return {
        ...repo, repoId: 0, repositories: [repo], revision: 'test', branch: 'main', head: 'abc',
        fingerprint: String(files.length), files: [...files], remotes: [], lists: [], refs: []
      }
    }
    if (op === 'probe') {
      probes++
      return { changed: data.fingerprint !== String(files.length) }
    }
    if (op === 'diff') return { patch: '@@ -1 +1 @@\n-old\n+new\n', layer: 'all' }
    throw new Error(op)
  })
  const checkbox = () => $('tree').querySelector('.file-row input')
  await wait(checkbox)
  const box = checkbox()
  const pointer = type => checkbox().dispatchEvent(new w.MouseEvent(type, { bubbles: true }))
  pointer('pointerdown')
  w.dispatchEvent(new w.Event('focus'))
  await delay(0)
  assert.ok(box.isConnected)
  assert.equal(probes, 1)
  assert.equal(reads, 1)
  pointer('pointerup')
  box.click()
  await delay(0)
  assert.ok(checkbox().checked)
  assert.match($('count').textContent, /已选 1 \/ 1/)

  box.click()
  files.push({ path: 'external', status: '??', stamp: '2' })
  w.dispatchEvent(new w.Event('focus'))
  pointer('pointerdown')
  await delay(0)
  assert.equal(reads, 2)
  assert.ok(box.isConnected)
  pointer('pointerup')
  box.click()
  await wait(() => $('total').textContent === '2')
  assert.ok(checkbox().checked)
  assert.match($('count').textContent, /已选 1 \/ 2/)

  files.pop()
  pointer('pointerdown')
  w.dispatchEvent(new w.Event('focus'))
  await delay(0)
  assert.equal($('total').textContent, '2')
  pointer('pointercancel')
  await wait(() => $('total').textContent === '1')
  assert.ok(checkbox().checked)
})

test('A regular commit marks Push without checking the remote, including after reopening and switching branches', async t => {
  const repo = { id: 0, name: 'demo', root: '/demo' }
  let branch = 'main', commits = 0, checks = 0, pushes = 0
  function call({ op }) {
    if (op === 'state') {
      const ahead = branch === 'main' ? commits - pushes : 0
      return {
        ...repo, repoId: 0, repositories: [repo], revision: branch + commits, branch, head: 'abc' + commits,
        files: commits ? [] : [{ path: 'a', status: '.M', stamp: '1' }], lists: [], refs: [],
        remotes: [{ name: 'origin' }], remote: 'origin', target: branch, upstream: 'origin/' + branch,
        pushRemote: 'origin', pushTarget: branch, ahead, pushAhead: ahead, behind: 0
      }
    }
    if (op === 'diff') return { patch: '', layer: 'all' }
    if (op === 'commit') {
      commits++
      return { notice: 'committed' }
    }
    if (op === 'pushPreview') {
      checks++
      return { base: 'abc0', tip: 'abc1', count: 1, commits: [{ hash: 'abc1', subject: 'local' }], files: [] }
    }
    if (op === 'push') {
      pushes++
      return { notice: 'pushed' }
    }
    if (op === 'job') return { commands: [] }
    throw new Error(op)
  }
  const first = await openPanel(t, call)
  await first.wait(() => first.$('tree').querySelector('.file-row input'))
  assert.equal(first.$('push').dataset.state, undefined)
  first.$('tree').querySelector('.file-row input').click()
  first.$('message').value = 'local'
  first.$('message').dispatchEvent(new first.w.Event('input'))
  first.$('commit').click()
  await first.wait(() => commits && !first.$('push').disabled)
  assert.equal(first.$('push').dataset.state, 'pending')
  assert.match(first.$('push').dataset.tip, /有 1 个提交待推送.*origin\/main/)
  assert.ok(!first.$('dialog').open)

  const { w, $, wait } = await openPanel(t, call)
  w.HTMLDialogElement.prototype.showModal = w.HTMLDialogElement.prototype.show = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  const push = $('push')
  await wait(() => !push.disabled)
  assert.equal(push.dataset.state, 'pending')
  assert.equal(push.getAttribute('aria-label'), push.dataset.tip)
  branch = 'other'
  $('refresh').click()
  await wait(() => !push.disabled && $('branch').textContent === branch)
  assert.equal(push.dataset.state, undefined)
  assert.equal(push.dataset.tip, push.dataset.hint)
  branch = 'main'
  $('refresh').click()
  await wait(() => !push.disabled && $('branch').textContent === branch)
  assert.equal(push.dataset.state, 'pending')
  assert.equal(checks, 0)
  push.click()
  await wait(() => push.dataset.state === 'ready' && !$('ok').disabled)
  assert.equal(checks, 1)
  assert.equal(pushes, 0)
  $('ok').click()
  await wait(() => push.dataset.state === 'success')
  assert.equal(pushes, 1)
  await wait(() => !push.dataset.state)
  assert.equal(push.dataset.tip, push.dataset.hint)
})

test('Reconcile the Push dot with a refreshed tracking ref or an empty preview of the default destination', async t => {
  const repo = { id: 0, name: 'demo', root: '/demo' }
  let ahead = 3, synced = false
  const { w, $, wait } = await openPanel(t, ({ op }) => {
    if (op === 'state') return {
      ...repo, repoId: 0, repositories: [repo], revision: 'test', branch: 'main', head: 'abc',
      remotes: [{ name: 'origin' }], pushRemote: 'origin', pushTarget: 'main', pushAhead: ahead,
      files: [], lists: [], refs: []
    }
    if (op === 'pushPreview') return synced
      ? { base: 'abc', tip: 'abc', commits: [], count: 0, files: [] }
      : { base: 'old', tip: 'abc', commits: [{ hash: 'abc', subject: 'local' }], count: 1, files: [] }
    if (op === 'job') return { commands: [] }
    throw new Error(op)
  })
  w.HTMLDialogElement.prototype.showModal = w.HTMLDialogElement.prototype.show = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  const push = $('push')
  await wait(() => !push.disabled)
  assert.match(push.dataset.tip, /有 3 个提交待推送/)
  push.click()
  await wait(() => push.dataset.state === 'ready')
  assert.match(push.dataset.tip, /有 1 个提交待推送/)
  $('back').click()
  ahead = 0
  $('refresh').click()
  await wait(() => !push.disabled)
  assert.equal(push.dataset.state, undefined)

  ahead = 2
  synced = true
  $('refresh').click()
  await wait(() => !push.disabled)
  assert.match(push.dataset.tip, /有 2 个提交待推送/)
  push.click()
  await wait(() => $('body').textContent.includes('没有待推送的提交'))
  $('back').click()
  assert.equal(push.dataset.state, undefined)
})

test('Complete push targets on the configured remote and auto-preview only the latest selection', async t => {
  const repositories = [{ id: 0, name: 'sample', root: '/sample' }]
  const checks = []
  const first = 'feature/v2.130.0/OMS-9661', second = 'feature/v2.130.0/OMS-9691'
  const refs = [
    ['remotes', 'fork/' + first], ['remotes', 'fork/' + second], ['remotes', 'origin/OMS-9692'],
    ['remotes', 'fork2/OMS-9693'], ['heads', 'fork/OMS-9694'], ['tags', 'fork/OMS-9695']
  ].map(([type, name]) => ({ type, name, ref: 'refs/' + type + '/' + name }))
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repositories[0], repositories, repoId: 0, revision: 'test', branch: 'main', head: 'abc',
      remotes: [{ name: 'origin' }, { name: 'fork', target: '/fork.git' }], pushRemote: 'fork', pushTarget: 'main',
      files: [], lists: [], refs
    }
    if (op === 'pushPreview') return new Promise((resolve, reject) => {
      checks.push({ route: data.remote + '/' + data.target, resolve, reject })
    })
    if (op === 'job') return { commands: [] }
    throw new Error(op)
  })
  w.HTMLDialogElement.prototype.showModal = w.HTMLDialogElement.prototype.show = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  const type = value => {
    $('pushTarget').value = value
    $('pushTarget').dispatchEvent(new w.Event('input'))
  }
  const result = { base: '', tip: 'abc', count: 1, commits: [{ hash: 'abc', subject: 'change' }], files: [] }
  await wait(() => !$('push').disabled)
  $('push').click()
  await wait(() => checks.length === 1)
  assert.ok($('ok').disabled && !$('retryPush'))
  assert.equal($('pushRemote').textContent, 'fork')
  assert.ok(!$('pushRemote').matches('select, input, button'))
  assert.doesNotMatch($('body').textContent, /\/fork\.git|\/sample|首次推送将建立|将推送该分支/)
  assert.equal($('body').querySelector('.push-page > details'), null)
  assert.ok($('dismissPush').closest('.dialog-actions'))
  const target = $('pushTarget')
  const key = key => target.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }))
  const options = () => [...$('body').querySelectorAll('[role=option]')]
  target.focus()
  type('oms-96')
  assert.deepEqual(options().map(o => o.textContent), [first, second])
  assert.equal(options()[0].querySelector('mark').textContent, 'OMS-96')
  assert.equal(target.getAttribute('aria-expanded'), 'true')
  key('Escape')
  assert.ok($('dialog').open)
  assert.equal(target.getAttribute('aria-expanded'), 'false')
  assert.equal(target.value, 'oms-96')
  type('oms96')
  key('ArrowDown')
  key('Enter')
  assert.equal(target.value, second)
  assert.equal(w.document.activeElement, target)
  assert.equal(target.getAttribute('aria-expanded'), 'false')
  assert.ok($('ok').disabled)
  await wait(() => checks.length === 2)
  checks[1].reject(new Error('offline'))
  await wait(() => $('retryPush'))
  assert.match($('body').textContent, /offline/)
  assert.equal($('push').dataset.state, 'failed')
  assert.ok($('ok').disabled && !$('retryUpdate'))
  $('retryPush').click()
  await wait(() => checks.length === 3)
  assert.ok(!$('retryPush') && $('ok').disabled)
  checks[2].resolve(result)
  await wait(() => !$('ok').disabled)
  checks[0].reject(new Error('obsolete'))
  await wait(() => $('elapsed').hidden)
  assert.ok(!$('retryPush') && !$('ok').disabled)
  assert.equal($('push').dataset.state, 'ready')
  assert.ok($('body').querySelector('.push-route').textContent.includes('fork/' + second))

  target.focus()
  const preview = $('body').querySelector('.push-preview')
  const height = w.getComputedStyle(preview).height
  const confirmWeight = w.getComputedStyle($('ok')).fontWeight
  assert.ok(height && height !== 'auto')
  type('')
  assert.ok($('ok').disabled && !preview.childElementCount)
  assert.equal(target.getAttribute('aria-expanded'), 'false')
  assert.equal(w.getComputedStyle(preview).height, height)
  assert.equal(w.getComputedStyle($('ok')).fontWeight, confirmWeight)
  type('feature')
  assert.ok($('ok').disabled && !$('body').querySelector('.push-review'))
  assert.equal(options().length, 2)
  target.blur()
  assert.equal(target.getAttribute('aria-expanded'), 'false')
  target.focus()
  type('feature/new')
  assert.equal(target.getAttribute('aria-expanded'), 'false')
  await wait(() => checks.length === 4)
  assert.deepEqual(checks.map(c => c.route), ['fork/main', 'fork/' + second, 'fork/' + second, 'fork/feature/new'])
  assert.equal(w.document.activeElement, $('pushTarget'))
  type('  ')
  checks[3].resolve(result)
  await wait(() => $('elapsed').hidden)
  assert.ok($('ok').disabled && !$('body').querySelector('.push-review'))
  target.value = '9661'
  target.dispatchEvent(new w.InputEvent('input', { isComposing: true }))
  assert.equal(target.getAttribute('aria-expanded'), 'false')
  target.dispatchEvent(new w.CompositionEvent('compositionend'))
  options()[0].click()
  assert.equal(target.value, first)
  await wait(() => checks.length === 5)
  assert.equal(checks[4].route, 'fork/' + first)
  $('back').click()
  assert.equal($('push').dataset.state, 'checking')
  $('push').click()
  assert.equal($('pushTarget').value, first)
  assert.ok($('ok').disabled)
  $('cancel').click()
  checks[4].resolve(result)
  await wait(() => $('push').dataset.state === 'ready')
  assert.ok(!$('dialog').open)
  assert.equal($('push').getAttribute('aria-label'), $('push').dataset.tip)
  assert.ok($('push').dataset.tip.includes('fork/' + first))
  $('push').click()
  await wait(() => !$('ok').disabled)
  assert.equal($('pushTarget').value, first)
  type('cancelled')
  $('back').click()
  await delay(400)
  assert.equal(checks.length, 5)
  assert.ok(!$('dialog').open)

  $('push').click()
  await wait(() => !$('ok').disabled)
  type('discarded')
  await wait(() => checks.length === 6)
  $('dismissPush').click()
  assert.equal($('push').dataset.state, undefined)
  $('push').click()
  await wait(() => checks.length === 7)
  assert.equal(checks[6].route, 'fork/main')
  checks[5].resolve(result)
  await delay(0)
  assert.equal($('push').dataset.state, 'checking')
  $('back').click()
  $('push').click()
  checks[6].resolve({ ...result, commits: [], count: 0 })
  await wait(() => $('body').textContent.includes('没有待推送的提交'))
  assert.equal(checks.length, 7)
  assert.equal($('push').dataset.state, undefined)
})

test('Open the GitDock repository from the footer through the host or a native external link', async t => {
  const url = 'https://github.com/kings1990/codex-gitdock'
  for (const hasOpenLinks of [true, false]) {
    const opened = []
    const host = hasOpenLinks ? { openLink(url) { opened.push(url); return {} } } : {}
    const { w, $, wait } = await openPanel(t, () => ({ choices: [] }), host)
    await wait(() => !$('pluginUpdates').disabled)
    const link = $('pluginUpdates').previousElementSibling
    assert.equal(link.href, url)
    assert.equal(link.target, '_blank')
    assert.ok(link.relList.contains('noopener'))
    assert.equal(link.getAttribute('aria-label'), '在 GitHub 上为 GitDock 加星')
    assert.ok(link.querySelector('svg[aria-hidden="true"] path'))
    assert.deepEqual(opened, [])
    const click = new w.MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    assert.equal(click.defaultPrevented, hasOpenLinks)
    assert.deepEqual(opened, hasOpenLinks ? [url] : [])
  }
})

test('Format GitHub release notes and open links through the panel host only on click', async t => {
  const repository = 'kings1990/codex-gitdock'
  const url = 'https://github.com/' + repository
  const opened = []
  let notes = [
    "## What's Changed",
    '* Initial release by @kings1990 in ' + url + '/pull/1',
    '* Fix `git status` for **large repos** in ' + url + '/pull/12',
    '',
    '**Full Changelog**: ' + url + '/compare/v0.1.0...v0.2.0'
  ].join('\r\n')
  const { $, wait } = await openPanel(t, ({ op }) => {
    if (op === 'pluginUpdate') return { current: '0.1.0', latest: '0.2.0', available: true, repository, notes }
    return { choices: [] }
  }, { openLink(url) { opened.push(url); return {} } })
  await wait(() => !$('pluginLog').hidden)
  $('pluginUpdates').click()
  const log = $('pluginNotes')
  assert.ok($('pluginLog').open)
  assert.equal(log.querySelector('h3')?.textContent, "What's Changed")
  assert.equal(log.querySelectorAll('ul > li').length, 2)
  assert.equal(log.querySelector('li code').textContent, 'git status')
  assert.equal(log.querySelector('li strong').textContent, 'large repos')
  assert.equal(log.querySelector('p strong').textContent, 'Full Changelog')
  const links = [...log.querySelectorAll('a')]
  assert.deepEqual(links.map(a => [a.textContent, a.href]), [
    ['@kings1990', 'https://github.com/kings1990'],
    ['#1', url + '/pull/1'], ['#12', url + '/pull/12'],
    ['v0.1.0...v0.2.0', url + '/compare/v0.1.0...v0.2.0']
  ])
  assert.deepEqual(opened, [])
  links[1].click()
  assert.deepEqual(opened, [url + '/pull/1'])
  notes = ''
  $('checkPlugin').click()
  await wait(() => $('pluginLog').hidden)
  assert.equal(log.textContent, '')
})

test('Open modal and floating dialogs without triggering the close tooltip', async t => {
  const repo = { id: 0, name: 'sample', root: '/sample' }
  const { w, $, wait } = await openPanel(t, ({ op }) => {
    if (op === 'diff') return { patch: '@@ -1 +1 @@\n-old\n+new\n', layer: 'all' }
    if (op === 'pluginUpdate') return { current: '1.0', local: true }
    return {
      ...repo, repositories: [repo], repoId: 0, revision: 'rev', branch: 'main', head: 'abc',
      remotes: [{ name: 'origin' }], remote: 'origin', upstream: 'origin/main',
      files: [{ path: 'sample', status: '.M', stamp: '1' }], lists: [], refs: []
    }
  })
  const dialog = w.HTMLDialogElement.prototype
  dialog.showModal = dialog.show = function () {
    this.open = true
    const initial = this.querySelector('[autofocus]') || this.querySelector('button')
    initial.focus()
  }
  dialog.close = function () { this.open = false }
  await wait(() => !$('update').disabled)
  $('tree').querySelector('.file-row input').click()
  for (const [button, title, close] of [
    ['rollback', 'title', 'cancel'], ['settings', 'settingsTitle', 'closeSettings'],
    ['pluginUpdates', 'updateTitle', 'closeUpdates'], ['push', 'title', 'cancel']
  ]) {
    $(button).click()
    await delay(0)
    assert.equal($('tooltip').hidden, true, button)
    assert.equal(w.document.activeElement, $(title), button)
    $(close).click()
  }

  $('update').click()
  await delay(0)
  assert.equal($('tooltip').hidden, true)
  assert.equal(w.document.activeElement, $('updateMode'))

  $('cancel').focus()
  await wait(() => !$('tooltip').hidden && $('tooltip').textContent === $('cancel').dataset.tip)
  $('updateMode').focus()
  assert.equal($('tooltip').hidden, true)
  $('cancel').dispatchEvent(new w.Event('pointerover', { bubbles: true }))
  await wait(() => !$('tooltip').hidden && $('tooltip').textContent === $('cancel').dataset.tip)
})

test('Reopen a rejected push from the toolbar and require a new review after updating', async t => {
  const repositories = [{ id: 0, name: 'sample', root: '/sample' }]
  let revision = 1, branch = 'main', checks = 0, pushes = 0
  const { w, $, wait } = await openPanel(t, ({ op, data }) => {
    if (op === 'state') return {
      ...repositories[0], repositories, repoId: 0, revision: String(revision), branch, head: 'abc',
      remotes: [{ name: 'origin' }], remote: 'origin', target: 'main', upstream: 'origin/main',
      pushRemote: 'origin', pushTarget: 'main', files: [], lists: [], refs: []
    }
    if (op === 'pushPreview') {
      checks++
      if (data.target !== 'main') throw new Error('目标包含本地没有的提交，请先抓取并整合，不能强推。')
      const commits = revision > 2 ? [] : [{ hash: 'abc', subject: 'change' }]
      return { base: 'old', tip: 'abc', count: commits.length, commits, files: [] }
    }
    if (op === 'push') {
      pushes++
      throw new Error('rejected: non-fast-forward')
    }
    if (op === 'update') {
      revision++
      return { notice: 'updated' }
    }
    if (op === 'job') return { commands: [] }
    throw new Error(op)
  })
  w.HTMLDialogElement.prototype.showModal = w.HTMLDialogElement.prototype.show = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  const status = () => $('push').dataset.state
  await wait(() => !$('push').disabled)
  $('push').click()
  await wait(() => !$('ok').disabled)
  $('ok').click()
  await wait(() => status() === 'rejected' && !$('push').disabled)
  assert.match($('push').dataset.tip, /推送被拒绝/)
  branch = 'elsewhere'
  $('refresh').click()
  await wait(() => !$('push').disabled && $('branch').textContent === branch)
  assert.equal(status(), undefined)
  branch = 'main'
  $('refresh').click()
  await wait(() => !$('push').disabled && status() === 'rejected')
  $('push').click()
  assert.ok($('ok').disabled && $('retryUpdate') && $('retryPush'))
  assert.match($('body').textContent, /non-fast-forward/)
  $('retryUpdate').click()
  assert.ok($('updateMode'))
  assert.equal($('dismissPush'), null)
  assert.equal(revision, 1)
  $('ok').click()
  await wait(() => status() === 'ready' && $('dialog').open && !$('ok').disabled)
  assert.equal(checks, 2)
  assert.equal(pushes, 1)
  $('pushTarget').value = 'other'
  $('pushTarget').dispatchEvent(new w.Event('input'))
  await wait(() => status() === 'rejected')
  assert.ok($('retryPush') && !$('retryUpdate') && $('ok').disabled)
  $('dismissPush').click()
  assert.equal(status(), undefined)
  $('push').click()
  await wait(() => status() === 'ready')
  $('back').click()
  revision++
  $('refresh').click()
  await wait(() => !$('push').disabled && status() !== 'ready')
  $('push').click()
  await wait(() => $('body').textContent.includes('没有待推送的提交'))
  assert.equal(status(), undefined)
  assert.ok($('ok').disabled)
  assert.equal(pushes, 1)
})

test('Retry failed diff reads and cancel only the status bar job after switching repositories', async t => {
  const repositories = ['alpha', 'beta'].map((name, id) => ({ id, name, root: '/' + name }))
  const jobs = new Map()
  const cancelled = []
  let failOnce = true
  async function call({ op, data }) {
    const { repoId, job } = data
    if (op === 'state') return {
      ...repositories[repoId], repoId, repositories, revision: 'test', branch: 'main', head: 'abc',
      remotes: [{ name: 'origin' }], files: [{ path: 'sample', status: '.M', stamp: '1' }], lists: [], refs: []
    }
    if (op === 'diff') {
      if (failOnce) { failOnce = false; throw new Error('read-error') }
      return { patch: '@@ -1 +1 @@\n-first\n+one\n@@ -10 +10 @@\n-last\n+two\n', layer: 'all' }
    }
    if (op === 'fetch') return new Promise(resolve => jobs.set(repoId, { job, resolve }))
    if (op === 'job') return { cancellable: true, commands: [{ verb: 'fetch-' + repoId }] }
    if (op === 'cancel') {
      cancelled.push({ repoId, job })
      return { cancelled: true }
    }
    throw new Error(op)
  }
  const { w, $, wait } = await openPanel(t, call)
  async function select(id) {
    $('repository').value = String(id)
    $('repository').dispatchEvent(new w.Event('change'))
    await wait(() => $('repository').value === String(id) && !w.document.body.classList.contains('busy'))
  }
  await wait(() => $('workDiff').textContent.includes('read-error'))
  $('workDiff').querySelector('.retry-diff').click()
  await wait(() => $('workDiff').querySelector('.next-hunk'))
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F7' }))
  assert.match($('workDiff').querySelector('.selected-hunk').textContent, /@@ -10/)
  $('fetch').click()
  await wait(() => !$('stopJob').hidden)
  await select(1)
  $('fetch').click()
  await wait(() => $('phase').textContent === 'git fetch-1')
  await select(0)
  assert.match($('status').textContent, /alpha/)
  assert.equal($('phase').textContent, 'git fetch-0')
  $('stopJob').click()
  await wait(() => cancelled.length && $('stopJob').hidden)
  assert.deepEqual(cancelled, [{ repoId: 0, job: jobs.get(0).job }])
  for (const { resolve } of jobs.values()) resolve({ notice: 'done' })
  await wait(() => $('elapsed').hidden)
  assert.ok($('stopJob').hidden)
})
