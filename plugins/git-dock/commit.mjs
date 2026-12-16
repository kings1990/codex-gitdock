import { access, constants, copyFile, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { selection } from './changes.mjs'
import { check, emptyTree, fileInput, hashPattern, pathspec, split0, stale } from './git-utils.mjs'
import { staged } from './saved.mjs'
import { partialEntry } from './partial.mjs'

// Build the reviewed tree independently of any additions made by project hooks.
async function reviewedTree(repo, s, selected, indexFile, indexOnly, parts) {
  await repo.git(['read-tree', s.head || '--empty'], { indexFile })
  const whole = [], entries = []
  for (const file of selected) {
    const part = parts.get(file.path)
    if (!part && !indexOnly) whole.push(file)
    else {
      const entry = part ? await partialEntry(repo, s, file, part) : file.index
      entries.push(entry + '\t' + file.path + '\0')
    }
  }
  if (whole.length) await repo.git(['add', '-A', ...pathspec], { indexFile, input: fileInput(whole) })
  if (entries.length) await repo.git(['update-index', '-z', '--index-info'], { indexFile, input: entries.join('') })
  const tree = (await repo.git(['write-tree'], { indexFile })).trim()
  check(hashPattern.test(tree), stale)
  const base = s.head || await emptyTree(repo)
  const paths = split0(await repo.git(['diff', '--no-renames', '--name-only', '-z', base, tree, '--']))
  const expected = new Set(selected.map(f => f.path))
  check(paths.length === expected.size && paths.every(p => expected.has(p)), stale)
  return tree
}

// Only this Git invocation uses the proxy. Nested Git calls and the original
// hooks must see the project's own hooksPath, including when it is relative.
const forward = `#!/bin/sh
export GIT_CONFIG_PARAMETERS="$GIT_DOCK_CONFIG"
hook="$GIT_DOCK_HOOKS/\${0##*/}"
`
const delegate = 'if test -x "$hook"; then exec "$hook" "$@"; fi\n'
const preCommit = `if test -x "$hook"; then "$hook" "$@" || exit $?; fi
tree=$(git write-tree) || exit 1
if test "$tree" != "$GIT_DOCK_TREE"; then
  echo git-dock-tree-mismatch >&2
  exit 1
fi
`
// The prepared transaction is the last veto point, after Git has built the
// actual commit but before it advances HEAD. Preserve stdin for the user's hook.
const transaction = `if test "$1" = prepared; then
  updates=$(cat) || exit 1
  while read -r old new ref; do
    if test "$ref" = HEAD || test "$ref" = "$GIT_DOCK_REF"; then
      tree=$(git --no-replace-objects rev-parse --verify "$new^{tree}") || exit 1
      if test "$old" != "$GIT_DOCK_HEAD" || test "$tree" != "$GIT_DOCK_TREE"; then
        echo git-dock-tree-mismatch >&2
        exit 1
      fi
    fi
  done <<EOF
$updates
EOF
  if test -x "$hook"; then printf '%s\\n' "$updates" | "$hook" "$@"; fi
else
  if test -x "$hook"; then exec "$hook" "$@"; fi
fi
`

async function guardHooks(repo, s, dir, tree) {
  const original = (await repo.git(['rev-parse', '--path-format=absolute', '--git-path', 'hooks'])).replace(/\n$/, '')
  const hooks = {
    'pre-commit': preCommit, 'reference-transaction': transaction,
    'prepare-commit-msg': delegate, 'commit-msg': delegate, 'post-commit': delegate,
    'post-rewrite': delegate, 'post-index-change': delegate, 'pre-auto-gc': delegate
  }
  for (const [name, body] of Object.entries(hooks)) {
    const path = join(dir, name)
    await writeFile(path, forward + body, { flag: 'wx', mode: 0o700 })
    await access(path, constants.X_OK)
  }
  return {
    GIT_DOCK_CONFIG: process.env.GIT_CONFIG_PARAMETERS || '', GIT_DOCK_HOOKS: original,
    GIT_DOCK_TREE: tree, GIT_DOCK_HEAD: s.head || '0'.repeat(tree.length), GIT_DOCK_REF: 'refs/heads/' + s.branch
  }
}

export async function commit(repo, s, op, { files, message, confirmed }) {
  check(typeof message === 'string' && message.trim() && !message.includes('\0') && message.length <= 10000, '请输入有效的提交信息')
  const indexOnly = op === 'commitIndex'
  const amend = op === 'amend'
  const selected = amend && Array.isArray(files) && !files.length ? [] : selection(s, files, { allowMixed: indexOnly })
  if (indexOnly) check(selected.every(staged), '只能提交已暂存的变更')
  const parts = new Map()
  for (const file of files) {
    if (!Object.hasOwn(file, 'partial')) continue
    check(confirmed === true && file.partial?.patchId, stale)
    parts.set(file.path, file.partial)
  }
  const dir = await mkdtemp(join(repo.dir, 'git-dock-commit-'))
  const indexFile = join(dir, 'index')
  const index = join(repo.dir, 'index')
  const lock = index + '.lock'
  const nextIndex = join(dir, 'next-index')
  let locked = false
  try {
    const tree = await reviewedTree(repo, s, selected, indexFile, indexOnly, parts)
    const hookEnv = await guardHooks(repo, s, dir, tree)
    if (parts.size && !indexOnly) {
      // Keep the original index until the private commit succeeds. A staged
      // partial file already contains the remaining changes in the right layer.
      const sync = selected.filter(f => !parts.has(f.path) || f.status === '.M')
      if (sync.length) {
        await writeFile(lock, '', { flag: 'wx' })
        locked = true
        await copyFile(index, nextIndex)
        await repo.git(['-c', 'core.hooksPath=' + join(dir, 'no-hooks'), 'reset', '-q', tree, ...pathspec],
          { indexFile: nextIndex, input: fileInput(sync) })
      }
    }
    const latest = await repo.state({ includeRecent: false })
    check(latest.revision === s.revision && !latest.blocked, stale)
    if (selected.length) selection(latest, selected, { allowMixed: indexOnly })
    const args = ['-c', 'core.hooksPath=' + dir.replaceAll(sep, '/'), 'commit', '-m', message.trim()]
    const fresh = parts.size ? [] : selected.filter(f => f.status === '??')
    try {
      if (indexOnly || parts.size) {
        if (amend) args.push('--amend')
        await repo.git(args, { indexFile, hookEnv })
      } else {
        // --only lets Git lock and update just the selected paths in the real index.
        if (fresh.length) await repo.git(['add', '-N', ...pathspec], { input: fileInput(fresh) })
        await repo.git([...args, '--only', ...(amend ? ['--amend'] : []), ...(selected.length ? pathspec : [])],
          { input: fileInput(selected), hookEnv })
      }
    } catch (err) {
      if (fresh.length) {
        const pending = new Set((await repo.status()).files.filter(f => f.status === '.A').map(f => f.path))
        const undo = fresh.filter(f => pending.has(f.path))
        if (undo.length) await repo.git(['reset', '-q', ...pathspec], { input: fileInput(undo) })
      }
      if (err.message.includes('git-dock-tree-mismatch')) throw new Error('提交内容与确认不一致，已停止。请检查 Git 钩子和文件后重试。')
      throw err
    }
    const actual = (await repo.git(['--no-replace-objects', 'rev-parse', '--verify', 'HEAD^{tree}']).catch(() => '')).trim()
    if (actual !== tree) {
      const paths = actual && await repo.git(['diff', '--no-renames', '--name-only', tree, actual, '--']).catch(() => '')
      return { warning: true, notice: '提交已完成，但当前版本与确认不一致或无法核验。请在推送前检查历史。',
        paths: paths.length > 2000 ? paths.slice(0, 2000) + '…' : paths }
    }
    if (locked) {
      try {
        await rename(nextIndex, index)
      } catch {
        return { warning: true, notice: '提交已完成，但暂存区更新失败。请在推送前检查暂存区。' }
      }
    }
    return { notice: amend ? '已修订上次提交' : '已提交 ' + selected.length + ' 个文件' }
  } finally {
    if (locked) await rm(lock, { force: true })
    await rm(dir, { recursive: true, force: true })
  }
}
