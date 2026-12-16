import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { setTimeout as delay } from 'node:timers/promises'
import { panelResource, resource } from '../plugins/git-dock/panel.mjs'
import { createActivity } from '../plugins/git-dock/ui/extras.mjs'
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

async function openPanel(t, call) {
  const { text } = await panelResource(resource.uri)
  const { window: w } = new JSDOM(text, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(win) {
      const parent = {
        async postMessage({ method, id, params }) {
          const reply = payload => win.dispatchEvent(new win.MessageEvent('message', {
            source: parent, origin: 'https://host.example', data: { jsonrpc: '2.0', ...payload }
          }))
          if (method === 'ui/initialize') reply({ id, result: { hostContext: { locale: 'zh' } } })
          else if (method === 'ui/notifications/initialized') {
            reply({ method: 'ui/notifications/tool-result', params: { _meta: { 'git-dock/session': 'example' } } })
          } else {
            try { reply({ id, result: { _meta: { gitDock: await call(params.arguments) } } }) }
            catch (error) { reply({ id, error: { message: error.message } }) }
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
