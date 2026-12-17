import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gitdock-upgrade-')))
const home = join(dir, 'home')
const market = join(dir, 'market')
const source = join(dir, 'source')
const repository = 'kings1990/codex-gitdock'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const run = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', timeout: 30000 })
const git = (...args) => run(market, 'git', ...args)
const cli = process.platform === 'win32' ? ['cmd.exe', '/d', '/c', 'codex'] : ['codex']
const codex = (...args) => JSON.parse(run(home, ...cli, 'plugin', ...args, '--json'))
const npx = process.platform === 'win32' ? ['cmd.exe', '/d', '/c', 'npx'] : ['npx']
const install = () => run(home, ...npx, '--offline', '--yes', 'git+' + pathToFileURL(source).href)

function publish(version) {
  const out = join(dir, version)
  run(source, process.execPath, 'scripts/version.mjs', version)
  run(source, process.execPath, 'scripts/stable.mjs', repository, out)
  cpSync(out, market, { recursive: true })
  git('add', '.')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', version)
}

try {
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]
  Object.assign(process.env, {
    HOME: dir, USERPROFILE: dir, CODEX_HOME: home, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(dir, 'config'), GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    npm_config_cache: join(dir, 'npm-cache')
  })
  for (const entry of ['.agents', 'plugins', 'scripts', 'install', 'package.json', 'package-lock.json', 'LICENSE']) {
    cpSync(new URL('../' + entry, import.meta.url), join(source, entry), { recursive: true })
  }
  run(source, 'git', 'init', '-q', '-b', 'main')
  run(source, 'git', 'add', '.')
  run(source, 'git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'installer')
  mkdirSync(home)
  mkdirSync(market)
  git('init', '-q', '-b', 'stable')
  git('config', '--global', 'url.' + pathToFileURL(market).href + '.insteadOf', 'https://github.com/' + repository + '.git')
  const { version } = read(join(source, 'package.json'))
  const next = version.replace(/\d+$/, n => String(Number(n) + 1))
  publish(version)
  const first = install()
  assert.ok(first.includes('Installed GitDock ' + version))
  assert.match(first, /new local Codex session.*\n.*missing.*restart Codex/)
  const installedPath = join(home, 'plugins/cache/git-dock/git-dock', version)
  assert.deepEqual(readFileSync(join(installedPath, 'LICENSE')), readFileSync(join(source, 'LICENSE')))
  const { createUpdater } = await import(pathToFileURL(join(installedPath, 'updates.mjs')))
  const update = createUpdater({
    version,
    fetch: async url => Response.json(url.endsWith('/latest') ? { tag_name: 'v' + next } : { repository, version: next })
  })
  publish(next)
  assert.equal((await update({ action: 'auto' })).latest, next)
  assert.equal(read(join(installedPath, 'release.json')).version, version)
  const result = await update({ action: 'install', version: next })
  assert.equal(result.installed, next, JSON.stringify(result))
  const { mcpServers } = read(join(home, 'plugins/cache/git-dock/git-dock', next, '.mcp.json'))
  const { command, args } = mcpServers['git-dock']
  const input = JSON.stringify({ id: 1, method: 'initialize', params: {} }) + '\n'
  const response = execFileSync(command, args, { cwd: dir, input, encoding: 'utf8', timeout: 10000 })
  assert.equal(JSON.parse(response).result.serverInfo.version, next)
  console.log('Codex stable marketplace + MCP:', version, '->', next)
  const latest = next.replace(/\d+$/, n => String(Number(n) + 1))
  publish(latest)
  const upgraded = install()
  assert.ok(upgraded.includes('Updated GitDock ' + next + ' -> ' + latest))
  assert.match(upgraded, /new local Codex session.*\n.*old version.*restart Codex/)
  const repeat = install()
  assert.ok(repeat.includes('GitDock ' + latest + ' is up to date'))
  assert.doesNotMatch(repeat, /restart Codex/)
  assert.equal(codex('list', '--marketplace', 'git-dock').installed[0].version, latest)
  console.log('npx install + upgrade + repeat:', version, '->', latest)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
