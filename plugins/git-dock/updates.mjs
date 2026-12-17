import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, cp, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { githubRepository, newer, stableVersion } from './versions.mjs'

const run = promisify(execFile)
const read = async file => JSON.parse(await readFile(file, 'utf8'))
const day = 86400000
const plugin = 'git-dock@git-dock'
const cachePath = 'plugins/cache/git-dock/git-dock'

async function runCodex(home, ...args) {
  // The project directory is not a trusted place to resolve a CLI or load its configuration.
  const env = { ...process.env, CODEX_HOME: home, GIT_TERMINAL_PROMPT: '0' }
  for (const name of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE']) delete env[name]
  const command = ['codex', 'plugin', ...args, '--json']
  if (process.platform === 'win32') command.unshift('cmd.exe', '/d', '/c')
  const { stdout } = await run(command.shift(), command, {
    cwd: home, env, timeout: args[0] === 'marketplace' && args[1] !== 'list' ? 90000 : 10000, windowsHide: true
  })
  return JSON.parse(stdout)
}

async function verifiedMarket(codex, repository) {
  const { marketplaces } = await codex('marketplace', 'list')
  const matches = marketplaces.filter(m => m.name === 'git-dock')
  if (matches.length > 1) throw Error('Multiple git-dock marketplaces found. Check codex plugin marketplace list.')
  const [market] = matches
  if (!market) return
  const source = market.marketplaceSource
  const url = 'https://github.com/' + repository.toLowerCase()
  if (source?.sourceType !== 'git' || ![url, url + '.git'].includes(source.source?.toLowerCase()) ||
      (await readFile(join(market.root, '.git/HEAD'), 'utf8')).trim() !== 'ref: refs/heads/stable') {
    throw Error('Check the git-dock marketplace. Expected ' + repository + ' on stable.')
  }
  return { root: market.root, source: source.source }
}

async function refreshMarket(codex, market) {
  const result = await codex('marketplace', 'upgrade', 'git-dock')
  if (result.errors?.length || !Array.isArray(result.upgradedRoots) ||
      result.upgradedRoots.some(root => root !== market.root)) throw Error('Marketplace refresh failed')
  return result.upgradedRoots.includes(market.root)
}

async function installedPlugin(codex, marketplace) {
  // An unscoped list also waits for unrelated remote marketplaces.
  const result = await codex('list', '--marketplace', marketplace).catch(err => {
    if (err.code === 'ENOENT') throw Error('Codex CLI not found. Install it with npm install -g @openai/codex.')
    if (err.code === 'ETIMEDOUT' || (err.killed && err.signal === 'SIGTERM')) {
      throw Error('Codex CLI timed out. Retry: codex plugin list --marketplace ' + marketplace + ' --json')
    }
    if (/unrecognized subcommand|unknown (?:command|option)|unexpected argument/i.test(err.stderr || err.message)) {
      throw Error('Update Codex CLI to a version that supports codex plugin list --marketplace and --json.')
    }
    throw err
  })
  if (!Array.isArray(result?.installed)) throw Error('Invalid Codex plugin list for ' + marketplace + '.')
  return result.installed.find(p => p.installed && p.pluginId === 'git-dock@' + marketplace)
}

async function installedVersion(codex, market) {
  const entry = await installedPlugin(codex, 'git-dock')
  if (entry?.enabled && entry.marketplaceSource?.source === market.source) return entry.version
}

async function verifyCache(dir, repository, version) {
  const manifest = await read(join(dir, '.codex-plugin/plugin.json'))
  const release = await read(join(dir, 'release.json'))
  const server = (await read(join(dir, '.mcp.json'))).mcpServers['git-dock']
  await access(join(dir, 'mcp.mjs'))
  if (manifest.name !== 'git-dock' || manifest.version !== version || release.repository !== repository ||
      release.version !== version || !server.args.some(arg => arg.includes(cachePath + '/' + version + '/mcp.mjs'))) {
    throw Error('Unexpected plugin cache')
  }
}

async function withBackup(root, dir, task) {
  // Codex can evict the running version while refreshing the marketplace.
  const temp = await mkdtemp(join(dir, 'backup-'))
  const backup = join(temp, 'git-dock')
  let copied = false
  let keep = false
  try {
    await cp(root, backup, { recursive: true })
    copied = true
    return await task()
  } catch (err) {
    const missing = copied && await stat(root).then(() => false, err => err.code === 'ENOENT')
    if (missing) {
      try {
        await rename(backup, root)
      } catch {
        keep = true
        throw Object.assign(Error('Could not restore GitDock. Backup: ' + backup), { code: 'RECOVERY' })
      }
    }
    throw err
  } finally {
    if (!keep) await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

async function upgrade({ codex, root, repository, current, version, dir }) {
  const market = await verifiedMarket(codex, repository).catch(() => null)
  if (!market) return 'source'
  const active = await installedVersion(codex, market).catch(() => null)
  const target = join(dirname(root), version)
  if (active === version) {
    return verifyCache(target, repository, version).catch(() => 'install')
  }
  if (active !== current) return 'source'
  return withBackup(root, dir, async () => {
    if (!await refreshMarket(codex, market) || await installedVersion(codex, market) !== version) {
      throw Error('Marketplace refresh failed')
    }
    await verifyCache(target, repository, version)
  }).catch(err => err.code === 'RECOVERY' ? 'recovery' : 'install')
}

async function withUpdateLock(dir, task) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  // The installer and separate MCP processes share the same plugin cache.
  const lock = join(dir, 'update.lock')
  const old = await stat(lock).catch(() => null)
  if (old && Date.now() - old.mtimeMs > 300000) await rmdir(lock).catch(() => {})
  try {
    await mkdir(lock)
  } catch (err) {
    if (err.code === 'EEXIST') return
    throw err
  }
  try {
    return await task()
  } finally {
    await rmdir(lock)
  }
}

export async function installFromGitHub({
  repository, home = process.env.CODEX_HOME || join(homedir(), '.codex'),
  codex = (...args) => runCodex(home, ...args)
}) {
  if (!isAbsolute(home)) throw Error('CODEX_HOME must be an absolute path.')
  if (!githubRepository.test(repository)) throw Error('Invalid GitDock repository.')
  const dir = join(home, 'git-dock')
  const result = await withUpdateLock(dir, async () => {
    if (await installedPlugin(codex, 'git-dock-local')) {
      throw Error('Local edition detected. To switch to GitHub, run codex plugin remove git-dock@git-dock-local first.')
    }
    const entry = await installedPlugin(codex, 'git-dock')
    if (entry && !entry.enabled) throw Error('GitDock is disabled. Enable it in Codex before updating.')
    const current = entry?.version
    let market = await verifiedMarket(codex, repository)
    if (entry && (!market || entry.marketplaceSource?.source !== market.source || !stableVersion.test(current))) {
      throw Error('Cannot verify the installed GitDock version or marketplace.')
    }

    async function sync() {
      if (market) {
        await refreshMarket(codex, market)
      } else {
        const added = await codex('marketplace', 'add', repository, '--ref', 'stable')
        market = await verifiedMarket(codex, repository)
        if (!market || added.marketplaceName !== 'git-dock') throw Error('Could not register the stable marketplace.')
      }
      const release = await read(join(market.root, 'plugins/git-dock/release.json'))
      const version = release.version
      if (release.repository !== repository || !stableVersion.test(version)) throw Error('Invalid stable release.')
      if (!entry) await codex('add', plugin)
      if (await installedVersion(codex, market) !== version) throw Error('Could not verify the installed GitDock version.')
      await verifyCache(join(home, cachePath, version), repository, version)
      return { current, installed: version }
    }
    return current ? withBackup(join(home, cachePath, current), dir, sync) : sync()
  })
  if (!result) throw Error('Another GitDock update is in progress. Try again shortly.')
  return result
}

async function channel(root, home, version) {
  try {
    const file = await read(join(root, 'release.json'))
    if (file.version === version && githubRepository.test(file.repository) && isAbsolute(home) &&
        await realpath(join(home, cachePath, version)) === await realpath(root)) return file.repository
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
}

export function createUpdater({
  version, home = process.env.CODEX_HOME || join(homedir(), '.codex'),
  root = fileURLToPath(new URL('.', import.meta.url)), codex = (...args) => runCodex(home, ...args),
  fetch = globalThis.fetch, now = Date.now
}) {
  const dir = join(home, 'git-dock')
  const file = join(dir, 'updates.json')
  let source, installed

  async function get(repository, endpoint, raw = false) {
    const response = await fetch('https://api.github.com/repos/' + repository + endpoint, {
      redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'User-Agent': 'codex-gitdock' }
    })
    if (!response.ok) throw Error('GitHub unavailable')
    return response.json()
  }

  async function latest(repository) {
    const info = await get(repository, '/releases/latest')
    const tag = info.tag_name
    if (info.draft || info.prerelease || typeof tag !== 'string' || !tag.startsWith('v') ||
        !stableVersion.test(tag.slice(1))) throw Error('Invalid release')
    return { latest: tag.slice(1), notes: String(info.body || '').slice(0, 16000) }
  }

  async function handle(repository, { action, version: target, auto }) {
    const saved = await read(file).catch(err => {
      if (err.code !== 'ENOENT') throw err
    })
    const state = saved?.repository === repository ? saved : { repository, auto: true }
    const result = error => ({
      current: version, repository, auto: state.auto, checkedAt: state.checkedAt,
      latest: state.latest, notes: state.notes, skipped: !!state.latest && state.skip === state.latest,
      available: !installed && newer(state.latest, version), installed, error
    })
    if (installed) return result()
    if (action === 'preference' && typeof auto === 'boolean') {
      state.auto = auto
    } else if (action === 'auto' || action === 'check') {
      const elapsed = now() - state.attempt
      if (action === 'auto' && (!state.auto || (elapsed >= 0 && elapsed < day))) return result(state.error)
      state.attempt = now()
      try {
        Object.assign(state, await latest(repository), { checkedAt: now(), error: undefined })
      } catch {
        state.error = 'check'
      }
    } else if (target === state.latest && newer(target, version) && action === 'skip') {
      state.skip = target
    } else if (target === state.latest && newer(target, version) && action === 'install') {
      try {
        if ((await latest(repository)).latest !== target) return result('changed')
        const stable = await get(repository, '/contents/plugins/git-dock/release.json?ref=stable', true)
        if (stable.repository !== repository || stable.version !== target) return result('changed')
      } catch {
        return result('check')
      }
      const error = await upgrade({ codex, root, repository, current: version, version: target, dir })
      if (!error) installed = target
      return result(error)
    } else {
      throw Error('Invalid update request')
    }
    const temp = join(dir, 'updates-' + randomUUID() + '.tmp')
    await writeFile(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
    try {
      await rename(temp, file)
    } catch (err) {
      await rm(temp, { force: true })
      throw err
    }
    return result(state.error)
  }

  return async data => {
    source ??= channel(root, home, version)
    const repository = await source
    if (!repository) {
      if (data.action !== 'auto' && data.action !== 'check') throw Error('Local installation')
      return { current: version, local: true }
    }
    return await withUpdateLock(dir, () => handle(repository, data)) ?? { current: version, repository, error: 'busy' }
  }
}
