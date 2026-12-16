import { readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, sep } from 'node:path'
import { Repository } from './git.mjs'
import { findTree } from './trees.mjs'

const defaultFile = join(homedir(), '.config', 'git-dock', 'groups.json')
const legacyFile = join(homedir(), '.config', 'git-desk', 'groups.json')

async function readGroups(file = defaultFile) {
  let groups
  try {
    groups = JSON.parse(await readFile(file, 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') {
      if (file === defaultFile) return readGroups(legacyFile)
      return { groups: [], file }
    }
    throw new Error('无法读取 GitDock 仓库分组，请检查 ' + file)
  }
  if (!Array.isArray(groups) || !groups.every(group => Array.isArray(group) &&
      group.every(path => typeof path === 'string' && isAbsolute(path) &&
        (process.platform !== 'win32' || parse(path).root.length > 1)))) {
    throw new Error('分组需为绝对路径组成的二维数组：' + file)
  }
  return { groups: groups.map(group => group.map(path => path.replaceAll('/', sep))), file }
}

function peers(root, groups, file) {
  const matches = groups.filter(group => group.includes(root))
  if (matches.length > 1) throw new Error('工作区属于多个分组，请检查 ' + file)
  return [...new Set(matches[0])].filter(path => path !== root)
}

async function openRoot(root) {
  if (await realpath(root) !== root) throw new Error('工作区路径已变化，请检查分组配置')
  const repo = await Repository.open(root)
  if (repo.root !== root) throw new Error('指定目录已不是 Git 工作区根目录')
  return repo
}

const describe = (root, id) => ({ id, root, name: basename(root) })

export async function openWorkspace(path, { groupsFile } = {}) {
  const first = await Repository.open(path)
  const { groups, file } = await readGroups(groupsFile)
  return workspace(first, groups, file)
}

export async function openPanelWorkspace(cwd) {
  const { groups, file } = await readGroups()
  const detached = dirname(cwd) === cwd
  if (!detached) {
    let first
    try {
      first = await Repository.open(cwd)
    } catch (err) {
      if (!err.message.startsWith('fatal: not a git repository')) throw err
    }
    if (first) return workspace(first, groups, file)
  }

  // A standalone Codex extension thread starts at /, with no active project.
  const roots = [...new Set(groups.flat())].filter(root => detached || dirname(root) === cwd)
  const choices = roots.map(describe)
  let selected
  return {
    async execute(op, data) {
      if (selected) return selected.execute(op, data)
      if (op === 'state') return { choices }
      if (op !== 'select') throw new Error('请先选择仓库。')
      const { choice } = data
      if (!Number.isSafeInteger(choice) || choice < 0 || choice >= roots.length) throw new Error('无效的仓库选项')
      const next = workspace(await openRoot(roots[choice]), groups, file)
      const state = await next.execute('state', {})
      selected = next
      return state
    }
  }
}

function workspace(first, groups, groupsFile) {
  const roots = [first.root, ...peers(first.root, groups, groupsFile)]
  const fixed = new Set(roots)
  const repositories = roots.map(describe)
  const opened = new Map([[0, first]])

  async function get(id) {
    if (!Number.isSafeInteger(id) || id < 0 || id >= roots.length) throw new Error('无效的工作区编号')
    const root = roots[id]
    if (!root) throw new Error('无效的工作区编号')
    if (!opened.has(id)) opened.set(id, await openRoot(root))
    return opened.get(id)
  }

  async function execute(op, data) {
    const repoId = op === 'state' && data.repoId === undefined ? 0 : data.repoId
    const repo = await get(repoId)
    if (op === 'openWorktree') {
      const { entry, target } = await findTree(repo, data.treeId)
      let id = roots.indexOf(entry.root)
      if (id === -1) {
        id = roots.push(entry.root) - 1
        repositories.push(describe(entry.root, id))
        opened.set(id, target)
      }
      return execute('state', { repoId: id })
    }
    if (op === 'removeWorktree' && fixed.has(data.typed)) throw new Error('不能移除会话或分组的工作树。')
    const result = await repo.execute(op, data)
    if (op === 'worktrees') {
      for (const tree of result.trees) if (fixed.has(tree.root)) tree.removable = false
    }
    if (op === 'removeWorktree') {
      const id = roots.indexOf(result.removed)
      if (id !== -1) {
        roots[id] = null
        opened.delete(id)
        repositories.splice(repositories.findIndex(r => r.id === id), 1)
      }
    }
    return op === 'state' ? { ...result, repoId, repositories } : result
  }

  return { root: first.root, repositories, get, execute }
}
