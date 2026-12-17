import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const dir = join(homedir(), '.config', 'git-dock')
const file = join(dir, 'preferences.json')
const lock = file + '.lock'
const maxSize = 8 * 1024 * 1024
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const flag = value => typeof value === 'boolean'
const width = value => Number.isInteger(value) && value >= 0 && value <= 65536
const tab = value => ['work', 'log', 'shelf', 'stash'].includes(value)
const grouping = value => ['module', 'directory', 'flat'].includes(value)
const list = value => Array.isArray(value) && value.length <= 10000 &&
  value.every(item => typeof item === 'string' && item.length <= 16384)
const globalRules = {
  language: value => ['auto', 'en', 'zh-CN'].includes(value),
  tab, startup: value => value === 'last' || tab(value),
  'log.ref': value => ['HEAD', '--all'].includes(value),
  'work.byDirectory': flag, 'work.byModule': flag, 'work.showIgnored': flag,
  'diff.wrap': flag, 'diff.sync': flag, 'diff.split': flag,
  'log.showAuthor': flag, 'log.showTime': flag, 'log.showHash': flag,
  'log.showRefs': flag, 'log.compactRefs': flag, 'log.showDetail': flag,
  'log.grouping': grouping, 'log.preview': flag,
  'push.grouping': grouping, 'push.split': flag,
  'sidebar.work': width, 'sidebar.log': width, 'sidebar.saved': width,
  'history.height': value => Number.isInteger(value) && value >= 25 && value <= 80
}
const repositoryRules = {
  folds: list, stars: list, update: value => ['', 'ff', 'merge', 'rebase'].includes(value),
  draft: value => typeof value === 'string' && value.length <= 100000
}

async function read() {
  try {
    const stat = await lstat(file)
    if (!stat.isFile() || stat.size > maxSize) throw Error()
    const data = JSON.parse(await readFile(file, 'utf8'))
    if (data?.version !== 1 || !record(data.global) || !record(data.repositories)) throw Error()
    return data
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    return { version: 1, global: {}, repositories: {} }
  }
}

function filter(values, rules) {
  return Object.fromEntries(Object.entries(rules).filter(([key, valid]) => valid(values[key]))
    .map(([key]) => [key, values[key]]))
}

let writes = Promise.resolve()

export async function readPreferences(scopes, state) {
  const { root, branch, head, revision } = state
  const ref = branch ? 'refs/heads/' + branch : 'HEAD/' + head
  // A running commit can finish after the panel has switched repositories or branches.
  if (root) scopes.set(revision, { root, ref })
  try {
    await writes
    const data = await read()
    const global = filter(data.global, globalRules)
    if (!root) return { global }
    const repo = data.repositories[root] ?? {}
    const repository = filter({ ...repo, draft: repo.drafts?.[ref] }, repositoryRules)
    return { global, repository }
  } catch {
    return { unavailable: true }
  }
}

async function acquire() {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  for (let attempt = 0; ; attempt++) {
    try {
      return await open(lock, 'wx', 0o600)
    } catch (err) {
      if (err.code !== 'EEXIST' || attempt >= 50) throw err
      await delay(20)
    }
  }
}

async function patch(scope, changes) {
  // Read under the lock so concurrent Codex processes don't overwrite unrelated preferences.
  const handle = await acquire()
  try {
    const data = await read()
    if (!scope) Object.assign(data.global, changes)
    else {
      const repo = data.repositories[scope.root] ??= {}
      if (!record(repo)) throw Error()
      const { draft, ...rest } = changes
      Object.assign(repo, rest)
      if (draft !== undefined) {
        repo.drafts ??= {}
        if (!record(repo.drafts)) throw Error()
        repo.drafts[scope.ref] = draft
      }
    }
    const json = JSON.stringify(data, null, 2) + '\n'
    if (Buffer.byteLength(json) > maxSize) throw Error()
    await handle.writeFile(json)
    await handle.close()
    await rename(lock, file)
  } catch (err) {
    await handle.close().catch(() => {})
    await unlink(lock).catch(() => {})
    throw err
  }
}

export async function savePreferences(scopes, data) {
  const { revision, changes } = data
  const scope = scopes.get(revision)
  const rules = scope ? repositoryRules : globalRules
  if ((revision !== undefined && !scope) || Object.keys(data).some(key => !['changes', 'revision'].includes(key)) ||
      !record(changes) || !Object.keys(changes).length ||
      !Object.entries(changes).every(([key, value]) => Object.hasOwn(rules, key) && rules[key](value))) {
    throw Error('无效的偏好设置。')
  }
  const pending = writes.then(() => patch(scope, changes))
  writes = pending.catch(() => {})
  try {
    await pending
    return { saved: true }
  } catch {
    throw Error('无法保存偏好设置，请检查 GitDock 配置文件。')
  }
}
