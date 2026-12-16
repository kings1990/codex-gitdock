import { randomUUID } from 'node:crypto'
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const reserved = new Set(['默认变更列表', '已跟踪', '未跟踪', '已忽略文件'])
const listPath = repo => join(repo.dir, 'git-desk-lists.json')
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 80 &&
  name === name.trim() && !/[\x00-\x1f\x7f]/.test(name) && !reserved.has(name)

export function isSystemFile(path) {
  return /(?:^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path)
}

export function checkSystemPaths(paths) {
  const blocked = [...paths].filter(isSystemFile)
  if (blocked.length) throw new Error('包含系统文件，已停止操作。请在终端核对：\n' + blocked.join('\n'))
}

async function readLists(repo) {
  const path = listPath(repo)
  try {
    if (!(await lstat(path)).isFile()) throw new Error()
    const { version, lists } = JSON.parse(await readFile(path, 'utf8'))
    if (version !== 1 || !Array.isArray(lists) || !lists.every(l => validName(l.name) &&
        Array.isArray(l.paths) && l.paths.every(p => typeof p === 'string')) ||
        new Set(lists.map(l => l.name)).size !== lists.length) throw new Error()
    return lists
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw new Error('无法读取变更列表，未覆盖本地数据。请检查 ' + path)
  }
}

export async function organize(repo, files) {
  const lists = await readLists(repo)
  const assigned = new Map()
  for (const { name, paths } of lists) for (const path of paths) assigned.set(path, name)
  const modules = new Map()
  async function nearest(dir) {
    if (!modules.has(dir)) {
      const pom = await lstat(join(repo.root, dir, 'pom.xml')).catch(() => null)
      modules.set(dir, pom?.isFile() ? dir : dir === '.' ? '' : await nearest(dirname(dir)))
    }
    return modules.get(dir)
  }
  for (const file of files) {
    file.list = assigned.get(file.path) || ''
    file.module = await nearest(dirname(file.path))
  }
  return lists
}

export function selection(s, files, { allowMixed = false } = {}) {
  if (!Array.isArray(files) || !files.length) throw new Error('请先勾选文件')
  const available = new Map(s.files.map(f => [f.path, f]))
  return files.map(item => {
    const file = available.get(item?.path)
    if (!file || file.stamp !== item.stamp) throw new Error('仓库或文件已变化，请刷新后重新确认。')
    if (file.reason && !(allowMixed && file.mixed && !file.system)) throw new Error(file.reason)
    available.delete(file.path)
    return file
  })
}

export async function editList(repo, s, { action, name, target, files }) {
  const lists = await readLists(repo)
  const list = lists.find(l => l.name === name)
  if (action === 'create' || action === 'rename') {
    const title = action === 'create' ? name : target
    if (!validName(title) || lists.some(l => l.name === title)) throw new Error('列表名无效、保留或已存在')
  }
  if (action === 'create') lists.push({ name, paths: [] })
  else if (!list && !(action === 'move' && name === '')) throw new Error('列表不存在，请刷新')
  if (action === 'rename') list.name = target
  else if (action === 'remove') lists.splice(lists.indexOf(list), 1)
  else if (action === 'move' || (action === 'create' && files !== undefined)) {
    const moved = new Set(selection(s, files).map(f => f.path))
    for (const entry of lists) {
      entry.paths = entry.paths.filter(p => !moved.has(p))
      if (entry.name === name) entry.paths.push(...moved)
    }
  } else if (action !== 'create') throw new Error('无效的列表操作')
  const path = listPath(repo)
  const tmp = path + '.' + randomUUID()
  await writeFile(tmp, JSON.stringify({ version: 1, lists }), { flag: 'wx', mode: 0o600 })
  try {
    await rename(tmp, path)
  } catch (err) {
    await unlink(tmp)
    throw err
  }
  return { notice: '变更列表已更新，文件和暂存区未修改' }
}

export async function ignored(repo) {
  // Keep whole ignored directories collapsed instead of walking dependency trees.
  const raw = await repo.git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory', '-z'])
  const paths = raw.split('\0').slice(0, -1).filter(path => !isSystemFile(path))
  return { paths: paths.slice(0, 2000), total: paths.length }
}
