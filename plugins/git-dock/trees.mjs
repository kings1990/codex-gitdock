import { realpath } from 'node:fs/promises'
import { saved } from './saved.mjs'
import { createHash } from 'node:crypto'
import { normalize } from 'node:path'
import { check, hashPattern, stale } from './git-utils.mjs'

export async function worktrees(repo) {
  const raw = await repo.git(['worktree', 'list', '--porcelain', '-z'])
  const trees = raw.split('\0\0').filter(Boolean).map((record, index) => {
    const fields = record.split('\0')
    const value = key => fields.find(f => f.startsWith(key + ' '))?.slice(key.length + 1)
    const root = normalize(value('worktree'))
    const id = createHash('sha256').update(record).digest('hex')
    const head = value('HEAD')
    const branch = value('branch')?.replace(/^refs\/heads\//, '')
    const missing = fields.some(f => /^(prunable|bare)( |$)/.test(f)) || root.includes('\uFFFD')
    const current = repo.root === root
    const removable = !missing && !current && index > 0 && !!branch && hashPattern.test(head) &&
      !fields.some(f => /^locked( |$)/.test(f))
    return { id, root, branch, head, current, missing, removable }
  })
  return { trees }
}

export async function findTree(repo, id) {
  const { trees } = await worktrees(repo)
  const entry = trees.find(tree => tree.id === id)
  check(entry && !entry.missing && await realpath(entry.root) === entry.root, stale)
  const target = await repo.constructor.open(entry.root)
  check(target.common === repo.common && target.root === entry.root, stale)
  return { entry, target }
}

export async function removeTree(repo, data) {
  const { entry, target } = await findTree(repo, data.treeId)
  check(data.confirmed === true && entry.removable && data.typed === entry.root && target.dir !== repo.common, stale)
  const state = await target.state({ includeRecent: false })
  const { entries } = await saved(target, { kind: 'shelf' })
  check(!entries.length, '工作树中仍有搁置或回滚备份，不能移除。')
  check(!state.blocked && state.branch === entry.branch && state.head === entry.head &&
    !state.files.length && !await target.git(['ls-files', '--others', '-z']),
    '工作树有改动、未跟踪或忽略文件，不能移除。')
  await repo.git(['worktree', 'remove', '--', entry.root])
  return { notice: '已移除工作树，保留本地分支。', removed: entry.root }
}
