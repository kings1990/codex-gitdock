import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, symlinkSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { panelClient } from './panel-client.mjs'

const open = { name: 'open_git_dock', arguments: {} }
const ui = (session, op = 'state', data = {}) => ({ name: 'git_dock_ui', arguments: { session, op, data } })

function project(t, git = true, detached = false) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'dock test ')))
  const root = join(home, 'project')
  const cwd = join(root, 'src')
  mkdirSync(cwd, { recursive: true })
  if (git) execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  writeFileSync(join(cwd, 'mcp.mjs'), 'throw Error("Repository scripts must not run")')
  const client = panelClient(home, detached ? '/' : cwd)
  t.after(() => {
    client.close()
    rmSync(home, { recursive: true, force: true })
  })
  function configure(groups, name = 'git-dock') {
    const dir = join(home, '.config', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'groups.json'), JSON.stringify(groups))
  }
  return { root, cwd, home, configure, ...client }
}

test('Serve a self-contained panel without network resources or credentials and reject arbitrary resource paths', async t => {
  const { send } = project(t, false)
  const { resources: [{ uri }] } = await send('resources/list')
  const { contents: [page] } = await send('resources/read', { uri })
  assert.equal(page.mimeType, 'text/html;profile=mcp-app')
  assert.match(page.text, /<title>GitDock<\/title>/)
  assert.match(page.text, /ui\/initialize/)
  assert.match(page.text, /id="commit"/)
  assert.match(page.text, /id="language"/)
  assert.match(page.text, /role="tooltip"/)
  assert.doesNotMatch(page.text, /showSystem|systemFilter|systemCount|显示系统文件/)
  assert.doesNotMatch(page.text, /<script[^>]+src=|<link[^>]+href="\/|127\.0\.0\.1|sessionStorage|\bfetch\(/)
  await assert.rejects(send('resources/read', { uri: 'file:///etc/hosts' }))
})

test('Serve the current panel only at exact current and previously published resource URIs', async t => {
  const { send } = project(t, false)
  const { resources } = await send('resources/list')
  assert.equal(resources.length, 1)
  assert.match(resources[0].uri, /^ui:\/\/git-dock\/panel-/)
  const { contents: [current] } = await send('resources/read', { uri: resources[0].uri })
  for (const version of ['1.9.0', '1.10.0', '1.11.0', '1.11.1', '1.11.2', '1.12.0']) {
    const old = await send('resources/read', { uri: 'ui://git-dock/panel-' + version + '.html' })
    assert.equal(old.contents[0].text, current.text)
  }
  for (const version of ['1.2.0', '1.2.1', '1.2.2', '1.2.3', '1.3.0', '1.3.1', '1.4.0', '1.4.1', '1.4.2', '1.5.0', '1.6.0', '1.6.1', '1.8.0', '1.8.1']) {
    const uri = 'ui://git-desk/panel-' + version + '.html'
    const { contents: [page] } = await send('resources/read', { uri })
    assert.equal(page.uri, uri)
    assert.equal(page.text, current.text)
    assert.equal(page.mimeType, current.mimeType)
  }
  for (const uri of ['ui://git-desk/panel-1.2.0.html?old', 'ui://git-desk/panel-9.9.9.html', 'ui://other/panel-1.2.0.html']) {
    await assert.rejects(send('resources/read', { uri }), /未找到面板资源/)
  }
})

test('Forward only tool arguments and threadId, keep credentials out of content and reject invalid or cross-session actions', async t => {
  const { root, call, send } = project(t)
  assert.equal((await send('tools/call', open)).isError, true)
  assert.equal((await call({ ...open, arguments: { repository: root } })).isError, true)
  const result = await call(open)
  const key = result._meta['git-dock/session']
  assert.match(key, /^[a-f0-9]{64}$/)
  assert.notEqual((await call(open))._meta['git-dock/session'], key)
  assert.ok(!JSON.stringify(result.content).includes(key))
  const request = ui(key, 'state', { repoId: 0 })
  const denied = await call(request, 'thread-b')
  assert.equal(denied.isError, true)
  assert.ok(!denied._meta?.['git-dock/sessionExpired'])
  assert.equal((await send('tools/call', request)).isError, true)
  assert.equal((await call(ui())).isError, true)
  const expired = await call(ui('0'.repeat(64)))
  assert.equal(expired.isError, true)
  assert.deepEqual(expired._meta, { 'git-dock/sessionExpired': true })
  assert.equal((await call(ui(key, 'state', null))).isError, true)
  assert.equal((await call(ui(key, 'select', { choice: 0 }))).isError, true)
  const copy = ui(key, 'copyText', { text: null })
  assert.match((await call(copy, 'thread-b')).content[0].text, /面板会话无效/)
  for (const text of [null, ['file'], '', 'path\0file', 'a'.repeat(1_048_577)]) {
    const invalid = await call(ui(key, 'copyText', { text }))
    assert.equal(invalid.isError, true)
    assert.match(invalid.content[0].text, /无效的复制内容/)
  }
  const check = ui(key, 'pluginUpdate', { action: 'auto' })
  assert.equal((await call(check, 'thread-b')).isError, true)
  assert.equal((await call(check))._meta.gitDock.local, true)
  assert.equal((await call(ui(key, 'pluginUpdate', { action: 'install', version: '99.0.0' }))).isError, true)
  const state = await call(request)
  assert.equal(state._meta.gitDock.root, root)
  assert.ok(!JSON.stringify(state.content).includes('mcp.mjs'))
  request.arguments.data.repoId = 1
  assert.equal((await call(request)).isError, true)
})

test('Scope preference patches to approved settings, worktrees and previously displayed branches', async t => {
  const { home, root, cwd, call, configure } = project(t)
  const other = join(cwd, 'web')
  execFileSync('git', ['init', '-q', '-b', 'main', other])
  configure([[root, other]])
  const session = (await call(open))._meta['git-dock/session']
  const read = async (repoId = 0) => (await call(ui(session, 'state', { repoId })))._meta.gitDock
  const patch = (changes, revision) => ui(session, 'preferences', { changes, revision })
  const main = await read()
  assert.deepEqual(main.preferences, { global: {}, repository: {} })
  const save = patch({ draft: 'main draft', folds: ['ignored'], stars: ['refs/heads/main'], update: 'merge' }, main.revision)
  assert.equal((await call(save, 'wrong-thread')).isError, true)
  for (const invalid of [
    patch({ draft: 'no scope' }), patch({ folds: ['x'] }, 'unknown'),
    patch({ startup: 'delete' }), patch({ 'log.ref': '--reflog' }),
    patch({ tab: 'delete' }), patch({ 'log.showDetail': 'false' }), patch({ 'sidebar.work': -1 }),
    patch({ 'diff.wrap': true, amend: true }), patch({ selected: ['a'] }), patch({ filter: 'x' }),
    patch({ update: 'force' }, main.revision), patch({ stars: [null] }, main.revision),
    patch({ ['__proto__']: { tab: 'log' } }),
    ui(session, 'preferences', { root: other, changes: { language: 'en' } })
  ]) assert.equal((await call(invalid)).isError, true, JSON.stringify(invalid.arguments.data))

  const peer = panelClient(home, root)
  try {
    const key = (await peer.call(open))._meta['git-dock/session']
    await peer.call(ui(key))
    const results = await Promise.all([
      call(save), call(patch({ tab: 'shelf', startup: 'last', 'log.ref': '--all' })),
      peer.call(ui(key, 'preferences', { changes: { 'diff.split': true } }))
    ])
    for (const result of results) {
      assert.deepEqual(result.content, [])
      assert.equal(result._meta.gitDock.saved, true)
    }
  } finally {
    await peer.close()
  }
  const file = join(home, '.config/git-dock/preferences.json')
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  const global = { tab: 'shelf', startup: 'last', 'log.ref': '--all', 'diff.split': true }
  assert.deepEqual((await read(1)).preferences, { global, repository: {} })
  execFileSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/topic'], { cwd: root })
  const topic = await read()
  assert.deepEqual(topic.preferences, { global, repository: { folds: ['ignored'], stars: ['refs/heads/main'], update: 'merge' } })
  await call(patch({ draft: 'topic draft' }, topic.revision))
  await call(patch({ draft: '' }, main.revision))
  assert.equal((await read()).preferences.repository.draft, 'topic draft')
  assert.ok(!readFileSync(file, 'utf8').includes('main draft'))
})

test('Keep a malformed preferences file intact without preventing workspace reads', async t => {
  const { home, call, root, configure } = project(t)
  configure([[root]])
  const file = join(home, '.config/git-dock/preferences.json')
  writeFileSync(file, '{incomplete')
  const session = (await call(open))._meta['git-dock/session']
  const state = (await call(ui(session)))._meta.gitDock
  assert.equal(state.root, root)
  assert.equal(state.preferences.unavailable, true)
  assert.equal((await call(ui(session, 'preferences', { changes: { language: 'en' } }))).isError, true)
  assert.equal(readFileSync(file, 'utf8'), '{incomplete')
})

test('Use legacy repository groups only when no new configuration exists', async t => {
  const { call, root, configure } = project(t, true, true)
  const choices = async () => {
    const session = (await call(open))._meta['git-dock/session']
    return (await call(ui(session)))._meta.gitDock.choices.map(r => r.root)
  }
  configure([[root]], 'git-desk')
  assert.deepEqual(await choices(), [root])
  configure([])
  assert.deepEqual(await choices(), [])
})

test('Show the panel outside repositories without scanning the disk or exposing unrelated groups', async t => {
  const { call, root, configure } = project(t, false)
  configure([[join(root, 'other')]])
  const session = (await call(open))._meta['git-dock/session']
  assert.deepEqual((await call(ui(session)))._meta.gitDock.choices, [])
  assert.equal((await call(ui(session, 'select', { choice: 0 }))).isError, true)
})

test('Require explicit repository selection at the filesystem root and scope subsequent operations to that selection', async t => {
  const { call, root, cwd, configure } = project(t, true, true)
  const web = join(cwd, 'web')
  const other = join(cwd, 'other')
  for (const repo of [web, other]) execFileSync('git', ['init', '-q', repo])
  configure([[root, web], [other]])
  const session = (await call(open))._meta['git-dock/session']
  const second = (await call(open))._meta['git-dock/session']
  const run = (op, data, key = session) => call(ui(key, op, data))
  const menu = await run('state', { repoId: 0 })
  assert.ok(!JSON.stringify(menu.content).includes(root))
  assert.deepEqual(menu._meta.gitDock.choices.map(r => r.root), [root, web, other])
  for (const op of ['log', 'diff', 'commit', 'push']) {
    assert.match((await run(op, { repoId: 0 })).content[0].text, /选择仓库/)
  }
  for (const choice of [-1, '0', null, root, 3]) {
    assert.equal((await run('select', { choice })).isError, true)
  }
  configure([[other]])
  const selected = await run('select', { choice: 1 })
  assert.equal(selected._meta.gitDock.root, web)
  assert.deepEqual(selected._meta.gitDock.repositories.map(r => r.root), [web, root])
  assert.equal((await run('state', { repoId: 1 }))._meta.gitDock.root, root)
  assert.equal((await run('state', { repoId: 2 })).isError, true)
  assert.equal((await run('select', { choice: 2 })).isError, true)
  assert.equal((await run('state', {}))._meta.gitDock.root, web)
  assert.equal((await run('state', {}, second))._meta.gitDock.choices.length, 1)
})

test('Offer only configured direct child repositories and allow retry after rejecting symlinks, missing paths or non-roots', async t => {
  const { call, root, cwd, configure } = project(t, false)
  const api = join(cwd, 'api')
  const link = join(cwd, 'link')
  const missing = join(cwd, 'missing')
  execFileSync('git', ['init', '-q', api])
  symlinkSync(api, link, 'junction')
  configure([[link], [missing], [api], [join(root, 'other')]])
  const session = (await call(open))._meta['git-dock/session']
  const select = choice => call(ui(session, 'select', { choice }))
  assert.deepEqual((await call(ui(session)))._meta.gitDock.choices.map(r => r.root), [link, missing, api])
  assert.equal((await select(0)).isError, true)
  assert.equal((await select(1)).isError, true)
  execFileSync('git', ['init', '-q', cwd])
  mkdirSync(missing)
  assert.equal((await select(1)).isError, true)
  assert.equal((await select(2))._meta.gitDock.root, api)
})
