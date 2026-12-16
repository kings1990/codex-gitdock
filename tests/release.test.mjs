import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('Declare the MIT license in installer and plugin metadata', () => {
  const json = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  assert.equal(json('package.json').license, 'MIT')
  assert.equal(json('package-lock.json').packages[''].license, 'MIT')
  assert.equal(json('plugins/git-dock/.codex-plugin/plugin.json').license, 'MIT')
})

test('Synchronize versions, reject tag and launch path mismatches and build an independent stable marketplace', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'GitDock release '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const entry of ['.agents', 'plugins', 'scripts', 'package.json', 'package-lock.json', 'LICENSE']) {
    cpSync(new URL('../' + entry, import.meta.url), join(cwd, entry), { recursive: true })
  }
  const read = file => readFileSync(join(cwd, file), 'utf8')
  const run = (...args) => execFileSync(process.execPath, args, { cwd, stdio: 'pipe' })
  const sync = (...args) => run('scripts/version.mjs', ...args)
  const version = JSON.parse(read('package.json')).version
  sync('--check', 'v' + version)
  assert.throws(() => sync('--check', 'v0.0.0'))
  assert.throws(() => sync('1.1.2-beta'))
  assert.throws(() => sync('0.0.0'))
  sync('999.0.1')
  sync('--check', 'v999.0.1')
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].version, '999.0.1')
  assert.ok(read('plugins/git-dock/.mcp.json').includes('git-dock-local/git-dock/999.0.1/mcp.mjs'))
  assert.ok(read('plugins/git-dock/ui/bridge.mjs').includes('999.0.1'))
  assert.ok(!existsSync(join(cwd, 'plugins/git-dock/release.json')))
  const repository = 'my-org/codex-gitdock'
  assert.throws(() => run('scripts/stable.mjs', '../bad', 'bad'))
  run('scripts/stable.mjs', repository, 'stable')
  assert.equal(read('stable/LICENSE'), read('LICENSE'))
  assert.equal(read('stable/plugins/git-dock/LICENSE'), read('LICENSE'))
  const notices = 'plugins/git-dock/ui/editor-licenses.txt'
  assert.equal(read('stable/' + notices), read(notices))
  assert.equal(JSON.parse(read('stable/.agents/plugins/marketplace.json')).name, 'git-dock')
  assert.ok(read('stable/plugins/git-dock/.mcp.json').includes('git-dock/git-dock/999.0.1/mcp.mjs'))
  assert.deepEqual(JSON.parse(read('stable/plugins/git-dock/release.json')), { repository, version: '999.0.1' })
  const path = 'plugins/git-dock/.mcp.json'
  writeFileSync(join(cwd, path), read(path).replace('999.0.1', '1.0.0'))
  assert.throws(() => sync('--check'))
})
