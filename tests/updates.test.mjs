import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createUpdater, installFromGitHub } from '../plugins/git-dock/updates.mjs'

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'GitDock updates ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const repository = 'example/codex-gitdock'
  const version = '1.9.9'
  const cache = join(home, 'plugins/cache/git-dock/git-dock')
  const root = join(cache, version)
  const market = join(home, 'market')
  const calls = []
  const urls = []
  const release = { tag_name: 'v1.10.0', body: 'Fixes', draft: false, prerelease: false }
  const source = { sourceType: 'git', source: 'https://github.com/' + repository + '.git' }
  const local = { name: 'git-dock', root: market, marketplaceSource: source }
  const entry = { pluginId: 'git-dock@git-dock', installed: true, enabled: true, marketplaceSource: source, version }
  const write = (dir, version) => {
    mkdirSync(join(dir, '.codex-plugin'), { recursive: true })
    writeFileSync(join(dir, 'release.json'), JSON.stringify({ repository, version }))
    writeFileSync(join(dir, '.codex-plugin/plugin.json'), JSON.stringify({ name: 'git-dock', version }))
    writeFileSync(join(dir, 'mcp.mjs'), '')
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: {
      'git-dock': { args: ['plugins/cache/git-dock/git-dock/' + version + '/mcp.mjs'] }
    } }))
  }
  write(root, version)
  mkdirSync(join(market, '.git'), { recursive: true })
  writeFileSync(join(market, '.git/HEAD'), 'ref: refs/heads/stable\n')
  const options = {
    home, root, version,
    fetch: async (url, options) => {
      urls.push(url)
      assert.equal(options.redirect, 'error')
      if (url === 'https://api.github.com/repos/' + repository + '/releases/latest') return Response.json(release)
      assert.equal(url, 'https://api.github.com/repos/' + repository + '/contents/plugins/git-dock/release.json?ref=stable')
      return Response.json({ repository, version: '1.10.0' })
    },
    codex: async (...args) => {
      calls.push(args.join(' '))
      switch (args.join(' ')) {
        case 'marketplace list': return { marketplaces: [local] }
        case 'list --marketplace git-dock': return { installed: [entry] }
        case 'marketplace upgrade git-dock':
          rmSync(root, { recursive: true })
          entry.version = '1.10.0'
          write(join(cache, '1.10.0'), '1.10.0')
          return { upgradedRoots: [market], errors: [] }
        default: throw new Error('Unexpected command')
      }
    }
  }
  return { options, calls, urls, release, source, market, root, entry, repository, local }
}

test('Register the stable marketplace once and refresh and verify the installed version on repeat runs', async t => {
  const { options, entry, local, market, repository } = fixture(t)
  const snapshot = join(market, 'plugins/git-dock')
  mkdirSync(snapshot, { recursive: true })
  const publish = version => writeFileSync(join(snapshot, 'release.json'), JSON.stringify({ repository, version }))
  publish(entry.version)
  let registered = false
  let installed = false
  let refreshes = 0
  const run = options.codex
  const codex = async (...args) => {
    const command = args.join(' ')
    switch (command) {
      case 'list --marketplace git-dock-local': return { installed: [] }
      case 'list --marketplace git-dock': return { installed: installed ? [entry] : [] }
      case 'marketplace list': return { marketplaces: registered ? [local] : [] }
      case 'marketplace add example/codex-gitdock --ref stable':
        assert.ok(!registered)
        registered = true
        return { marketplaceName: 'git-dock', alreadyAdded: false }
      case 'add git-dock@git-dock':
        assert.ok(registered && !installed)
        installed = true
        return { version: entry.version }
      case 'marketplace upgrade git-dock':
        refreshes++
        if (entry.version === '1.10.0') return { errors: [], upgradedRoots: [] }
    }
    return run(...args)
  }
  const install = () => installFromGitHub({ home: options.home, repository, codex })
  assert.deepEqual(await install(), { current: undefined, installed: '1.9.9' })
  publish('1.10.0')
  assert.deepEqual(await install(), { current: '1.9.9', installed: '1.10.0' })
  assert.deepEqual(await install(), { current: '1.10.0', installed: '1.10.0' })
  assert.equal(refreshes, 2)
})

test('Protect local, disabled and mismatched installations and prevent concurrent panel updates', async t => {
  const { options, entry, source, repository, calls, market } = fixture(t)
  const local = { pluginId: 'git-dock@git-dock-local', installed: true, enabled: true }
  const codex = async (...args) => args.join(' ') === 'list --marketplace git-dock-local'
    ? { installed: [local] } : options.codex(...args)
  const install = () => installFromGitHub({ home: options.home, repository, codex })
  await assert.rejects(install(), /Local edition detected/)
  assert.deepEqual(calls, [])
  local.installed = false
  entry.enabled = false
  await assert.rejects(install(), /disabled/i)
  entry.enabled = true
  const original = source.source
  source.source = 'https://github.com/other/codex-gitdock.git'
  await assert.rejects(install(), /stable/)
  source.source = original
  writeFileSync(join(market, '.git/HEAD'), 'ref: refs/heads/main\n')
  await assert.rejects(install(), /stable/)
  mkdirSync(join(options.home, 'git-dock/update.lock'), { recursive: true })
  await assert.rejects(install(), /in progress/i)
  assert.ok(!calls.includes('marketplace upgrade git-dock'))
})

test('Report scoped plugin check failures without falling back to a global list or changing marketplaces', async t => {
  const { options, repository } = fixture(t)
  const local = 'list --marketplace git-dock-local'
  const stable = 'list --marketplace git-dock'
  for (const [error, expected] of [
    [{ code: 'ENOENT' }, /Codex CLI not found/],
    [{ killed: true, signal: 'SIGTERM' }, /timed out.*git-dock-local/i],
    [{ code: 'ETIMEDOUT' }, /timed out.*git-dock-local/i],
    [{ stderr: "error: unrecognized subcommand 'plugin'" }, /update Codex CLI/i],
    [{ stderr: "error: unexpected argument '--marketplace' found" }, /update Codex CLI/i],
    [{ code: 'EACCES' }, /^Error: permission denied$/]
  ]) {
    const calls = []
    const codex = async (...args) => {
      calls.push(args.join(' '))
      throw Object.assign(Error('permission denied'), error)
    }
    await assert.rejects(installFromGitHub({ home: options.home, repository, codex }), expected)
    assert.deepEqual(calls, [local])
  }

  const calls = []
  const codex = async (...args) => {
    calls.push(args.join(' '))
    return calls.length === 1 ? { installed: [] } : {}
  }
  await assert.rejects(installFromGitHub({ home: options.home, repository, codex }), /invalid.*git-dock/i)
  assert.deepEqual(calls, [local, stable])
})

test('Refresh an existing marketplace before installation and propagate CLI errors', async t => {
  const { options, repository, calls } = fixture(t)
  const codex = async (...args) => {
    if (args[0] === 'list') return { installed: [] }
    if (args[1] === 'upgrade') return { errors: ['offline'], upgradedRoots: [] }
    return options.codex(...args)
  }
  await assert.rejects(installFromGitHub({ home: options.home, repository, codex }), /refresh/i)
  assert.ok(!calls.includes('add git-dock@git-dock'))
})

test('Keep local packages offline and prevent the panel from overriding the update source', async t => {
  const { options, calls, urls, root } = fixture(t)
  rmSync(join(root, 'release.json'))
  const update = createUpdater(options)
  assert.deepEqual(await update({ action: 'auto', repository: 'foo/codex-gitdock' }), { current: '1.9.9', local: true })
  await assert.rejects(update({ action: 'install', version: '1.10.0' }))
  assert.deepEqual([calls, urls], [[], []])
})

test('Compare stable versions numerically, cache for 24 hours and persist preferences without limiting manual checks', async t => {
  const { options, urls, calls, release } = fixture(t)
  let now = Date.now()
  options.now = () => now
  const update = createUpdater(options)
  const info = await update({ action: 'auto' })
  assert.equal(info.available, true)
  assert.equal(info.latest, '1.10.0')
  assert.equal(info.notes, 'Fixes')
  assert.equal(info.checkedAt, now)
  await update({ action: 'skip', version: info.latest })
  assert.equal((await createUpdater(options)({ action: 'auto' })).skipped, true)
  assert.equal(urls.length, 1)
  now += 86400000
  release.tag_name = 'v2.0.0'
  assert.equal((await update({ action: 'auto' })).skipped, false)
  assert.equal(urls.length, 2)
  await update({ action: 'preference', auto: false })
  now += 86400000
  assert.equal((await createUpdater(options)({ action: 'auto' })).auto, false)
  assert.equal(urls.length, 2)
  release.tag_name = 'v1.8.0'
  assert.equal((await update({ action: 'check' })).available, false)
  assert.equal(urls.length, 3)
  assert.deepEqual(calls, [])
})

test('Reject prereleases, drafts, malformed tags, unchecked versions and changes to stable', async t => {
  const { options, calls, release } = fixture(t)
  const update = createUpdater(options)
  const install = () => update({ action: 'install', version: '1.10.0' })
  await assert.rejects(install())
  for (const invalid of [{ prerelease: true }, { draft: true }, { tag_name: 'v1.10.0-rc.1' }, { tag_name: 'v01.10.0' }]) {
    const original = { ...release }
    Object.assign(release, invalid)
    assert.equal((await update({ action: 'check' })).error, 'check')
    Object.assign(release, original)
  }
  await update({ action: 'check' })
  await assert.rejects(update({ action: 'install', version: '../../wrong' }))
  release.tag_name = 'v2.0.0'
  assert.equal((await install()).error, 'changed')
  await update({ action: 'check' })
  assert.equal((await update({ action: 'install', version: '2.0.0' })).error, 'changed')
  assert.ok(!calls.includes('marketplace upgrade git-dock'))
})

test('Update only the registered same-source marketplace, verify the new cache and deduplicate installs', async t => {
  const { options, calls, source, market } = fixture(t)
  const update = createUpdater(options)
  const install = () => update({ action: 'install', version: '1.10.0' })
  await update({ action: 'check' })
  const original = source.source
  source.source = 'https://github.com/other/codex-gitdock.git'
  assert.equal((await install()).error, 'source')
  source.source = original
  writeFileSync(join(market, '.git/HEAD'), 'ref: refs/heads/main\n')
  assert.equal((await install()).error, 'source')
  writeFileSync(join(market, '.git/HEAD'), 'ref: refs/heads/stable\n')
  assert.equal((await install()).installed, '1.10.0')
  assert.equal((await update({ action: 'auto' })).installed, '1.10.0')
  assert.equal((await install()).installed, '1.10.0')
  assert.equal(calls.filter(v => v === 'marketplace upgrade git-dock').length, 1)
})

test('Coalesce concurrent checks and throttle background retries without delaying manual recovery', async t => {
  const { options, urls } = fixture(t)
  let resume, start
  const waiting = new Promise(resolve => { start = resolve })
  const network = new Promise(resolve => { resume = resolve })
  const original = options.fetch
  let attempts = 0
  options.fetch = async (...args) => {
    if (++attempts !== 1) return original(...args)
    start()
    await network
    throw Error('offline')
  }
  const update = createUpdater(options)
  const pending = update({ action: 'auto' })
  await waiting
  const other = createUpdater(options)
  assert.equal((await other({ action: 'auto' })).error, 'busy')
  resume()
  assert.equal((await pending).error, 'check')
  assert.equal((await other({ action: 'auto' })).error, 'check')
  assert.equal(attempts, 1)
  assert.equal((await update({ action: 'check' })).available, true)
  assert.equal(urls.length, 1)
})

test('Keep disabled plugins disabled and reject caches that disagree with installation records', async t => {
  const { options, calls, entry } = fixture(t)
  const run = options.codex
  options.codex = async (...args) => {
    const result = await run(...args)
    if (args[1] === 'upgrade') entry.version = '1.9.9'
    return result
  }
  const update = createUpdater(options)
  await update({ action: 'check' })
  entry.enabled = false
  assert.equal((await update({ action: 'install', version: '1.10.0' })).error, 'source')
  assert.ok(!calls.includes('marketplace upgrade git-dock'))
  entry.enabled = true
  assert.equal((await update({ action: 'install', version: '1.10.0' })).error, 'install')
})

test('Reject reported errors or missing installs even on a successful CLI exit and recover from a missing old cache', async t => {
  const { options, root } = fixture(t)
  const run = options.codex
  options.codex = async (...args) => {
    if (args[1] !== 'upgrade') return run(...args)
    rmSync(root, { recursive: true })
    return { errors: ['failed'] }
  }
  const update = createUpdater(options)
  await update({ action: 'check' })
  assert.equal((await update({ action: 'install', version: '1.10.0' })).error, 'install')
  assert.ok(existsSync(join(root, 'mcp.mjs')))
  options.codex = async (...args) => args[1] === 'upgrade' ? { errors: [] } : run(...args)
  const result = await createUpdater(options)({ action: 'install', version: '1.10.0' })
  assert.equal(result.error, 'install')
  assert.ok(!result.installed)
})
