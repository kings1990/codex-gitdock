import { lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkSystemPaths, isSystemFile } from './changes.mjs'
import { check, descriptors, diffFlags, hashPattern, split0, stale, validPath } from './git-utils.mjs'

export const branchWrites = ['create', 'createTag', 'worktree', 'updateBranch', 'checkoutUpdate',
  'checkoutRebase', 'rebase', 'pullRebase', 'pullMerge']

export function selectedBranch(s, { ref, oid }) {
  const branch = s.refs.find(r => r.ref === ref && r.type !== 'tags')
  check(branch && hashPattern.test(branch.oid) && branch.oid === oid && !branch.name.startsWith('-'), stale)
  return branch
}

// If a selected branch tracks an untracked path, the real index makes Git
// report a deletion. Compare just these paths using the selected tree as index.
async function compareRestored(repo, oid, paths, flags) {
  const dir = await mkdtemp(join(tmpdir(), 'git-dock-diff-'))
  const indexFile = join(dir, 'index')
  try {
    await repo.git(['read-tree', oid], { indexFile })
    let result = ''
    for (let i = 0; i < paths.length; i += 64) {
      result += await repo.git(['diff', ...flags, oid, '--', ...paths.slice(i, i + 64)], { indexFile })
    }
    return result
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function compareWorktree(repo, data) {
  const s = await repo.state({ includeRecent: false })
  const { oid } = selectedBranch(s, data)
  const { path } = data
  const untracked = s.files.filter(f => f.status === '??' && !f.system)
  if (path === undefined) {
    const flags = ['--no-ext-diff', '--name-status', '--no-renames', '-z']
    const raw = await repo.git(['diff', ...flags, oid, '--'])
    const files = new Map(descriptors(raw).filter(f => !isSystemFile(f.path)).map(f => [f.path, f]))
    const restored = []
    for (const f of untracked) {
      if (files.has(f.path) && !f.reason) {
        files.delete(f.path)
        restored.push(f.path)
      } else if (!files.has(f.path)) files.set(f.path, { path: f.path, status: '??', untracked: true })
    }
    if (restored.length) {
      const changed = descriptors(await compareRestored(repo, oid, restored, flags))
      for (const file of changed) files.set(file.path, { ...file, restored: true })
    }
    return { files: [...files.values()] }
  }
  check(validPath(path) && !isSystemFile(path), '文件路径无效')
  if (data.untracked || data.restored) {
    check(untracked.some(f => f.path === path && !f.reason), stale)
    if (data.restored) return { patch: await compareRestored(repo, oid, [path], diffFlags) }
    return repo.diff({ path, layer: 'all' })
  }
  return { patch: await repo.git(['diff', ...diffFlags, oid, '--', path]) }
}

async function optional(promise) {
  return promise.catch(err => {
    if (err.code !== 'ENOENT') throw err
  })
}

export async function checkUnused(repo, branch) {
  const inUse = '该分支正在其他工作树使用。'
  const trees = split0(await repo.git(['worktree', 'list', '--porcelain', '-z']))
  check(!trees.includes('branch ' + branch.ref), inUse)
  // A linked worktree can temporarily detach HEAD while still owning the branch.
  if (!trees.includes('detached')) return
  const linked = join(repo.common, 'worktrees')
  const names = await optional(readdir(linked)) || []
  for (const dir of [repo.common, ...names.map(name => join(linked, name))]) {
    for (const marker of ['rebase-merge/head-name', 'rebase-apply/head-name', 'BISECT_START']) {
      const head = await optional(readFile(join(dir, marker), 'utf8'))
      check(head?.trim() !== branch.ref && head?.trim() !== branch.name, inUse)
    }
  }
}

export async function historyCommit(repo, s, hash) {
  check(typeof hash === 'string' && hashPattern.test(hash) && hash.length === s.head.length &&
    (await repo.git(['cat-file', '-t', hash])).trim() === 'commit', '提交 ID 无效')
  return hash
}

async function create(repo, s, op, data) {
  const { name, folder } = data
  let oid
  if (data.hash !== undefined || op === 'createTag') {
    check(op !== 'worktree' && data.ref === undefined && !data.track && data.confirmed === true, stale)
    oid = await historyCommit(repo, s, data.hash)
  } else oid = data.ref === undefined ? s.head : selectedBranch(s, data).oid
  if (op === 'createTag') {
    check(typeof name === 'string' && name && !name.startsWith('-') && !name.includes('\0') &&
      !s.refs.some(r => r.ref === 'refs/tags/' + name), '标签名无效或已存在')
    await repo.git(['check-ref-format', 'refs/tags/' + name])
    await repo.git(['tag', '--no-sign', '--', name, oid])
    return { notice: '已创建本地标签' }
  }
  check(oid, '请完成首次提交后再创建分支')
  check(typeof name === 'string' && name && !name.startsWith('-') && !name.includes('\0') &&
    !s.refs.some(r => r.ref === 'refs/heads/' + name), '分支名无效')
  await repo.git(['check-ref-format', 'refs/heads/' + name])
  if (op === 'worktree') {
    check(typeof folder === 'string' && folder && folder === folder.trim() &&
      !/^[.]|[\\/:<>"|?*\x00-\x1f\x7f]/.test(folder), '请填写与仓库同级的新目录名。')
    const path = join(dirname(repo.root), folder)
    check(!await optional(lstat(path)), '目标目录已存在，请换一个目录名。')
    await repo.git(['worktree', 'add', '-b', name, '--', path, oid])
    return { notice: '已新建工作树：' + path }
  }
  if (s.head && oid !== s.head) {
    const deleted = s.files.filter(f => f.status.endsWith('D')).map(f => f.path)
    if (deleted.length) check(!(await repo.changedPaths(s.head, oid, deleted)).size,
      '目标分支改动了本地已删除的文件，请先处理。')
  }
  if (data.track) check(selectedBranch(s, data).type === 'remotes', stale)
  await repo.git(['switch', '--no-overwrite-ignore', '-c', name, oid])
  if (data.track) {
    const latest = await repo.state({ includeRecent: false })
    check(latest.branch === name && latest.head === oid && selectedBranch(latest, data).oid === oid, stale)
    await repo.git(['branch', '--set-upstream-to=' + data.ref, name])
  }
  return { notice: '已创建并切换到 ' + name }
}

export async function remoteSource(repo, s, branch) {
  const matches = s.remotes.filter(r => branch.name.startsWith(r.name + '/'))
  const invalid = '无法安全确定远端分支映射，请在终端核对。'
  check(branch.type === 'remotes' && matches.length === 1, invalid)
  const remote = matches[0].name
  const target = branch.name.slice(remote.length + 1)
  check(!remote.startsWith('-') && target && !target.startsWith('-'), invalid)
  const ref = 'refs/heads/' + target
  const specs = await repo.git(['config', '--get-all', 'remote.' + remote + '.fetch'], { allow: [1] })
  const rules = specs.trim().split('\n').map(spec => spec.replace(/^\+/, ''))
  check(!rules.some(rule => rule.startsWith('^')) &&
    (rules.includes('refs/heads/*:refs/remotes/' + remote + '/*') || rules.includes(ref + ':' + branch.ref)), invalid)
  return { remote, target, ref }
}

async function fetchBranch(repo, s, remote, ref, tracking) {
  check(s.remotes.some(r => r.name === remote) && !remote.startsWith('-') &&
    ref.startsWith('refs/heads/') && tracking.startsWith('refs/remotes/'), '请先设置上游分支')
  await repo.git(['fetch', '--no-prune', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
    '--refmap=', remote, '+' + ref + ':' + tracking], { network: true })
  const latest = await repo.state({ includeRecent: false })
  const source = latest.refs.find(r => r.ref === tracking)
  check(latest.revision === s.revision && !latest.blocked && source && hashPattern.test(source.oid), stale)
  return { latest, source }
}

const clean = s => check(!s.files.some(f => f.status !== '??'), '请先提交或收起本地变更。')

async function updateOther(repo, s, branch, data, checkout) {
  check(branch.type === 'heads' && branch.name !== s.branch && branch.upstream === data.previous, stale)
  if (checkout) clean(s)
  await checkUnused(repo, branch)
  const { latest, source } = await fetchBranch(repo, s, branch.remote, branch.merge, branch.upstream)
  const dest = selectedBranch(latest, data)
  check(dest.upstream === branch.upstream && dest.remote === branch.remote && dest.merge === branch.merge, stale)
  const base = (await repo.git(['merge-base', dest.oid, source.oid], { allow: [1] })).trim()
  check(base === source.oid || base === dest.oid, '所选分支与上游已分叉，无法快进更新。')
  if (checkout) {
    clean(latest)
    await repo.switchBranch(latest, dest)
    const switched = await repo.state({ includeRecent: false })
    check(switched.branch === dest.name && switched.head === dest.oid && !switched.blocked, stale)
    clean(switched)
    return repo.integrate('update', switched, source, {})
  }
  if (base === source.oid) return { notice: '所选分支已包含上游提交' }
  await checkUnused(repo, dest)
  await repo.git(['update-ref', '-m', 'GitDock: fast-forward', dest.ref, source.oid, dest.oid])
  return { notice: '已更新，未产生合并提交' }
}

async function checkRebase(repo, from, onto) {
  const base = (await repo.git(['merge-base', from, onto], { allow: [1] })).trim()
  check(hashPattern.test(base), '两个分支没有共同祖先，无法变基。')
  if (base === onto) return false
  const range = onto + '..' + from
  check(!await repo.git(['rev-list', '--merges', '-1', range, '--']), '待变基历史包含合并提交，请在终端核对。')
  // A rebase resets to the new base before replaying commits. Git may silently
  // overwrite ignored paths, even those touched only by an intermediate commit.
  const touched = await repo.changedPaths(from, onto)
  const replay = split0(await repo.git(['log', '--no-renames', '--format=', '--name-only', '-z', range, '--']))
  checkSystemPaths(replay)
  for (const path of replay) touched.add(path)
  const others = split0(await repo.git(['ls-files', '--others', '--directory', '--no-empty-directory', '-z']))
  const untracked = new Set(others.map(p => p.replace(/\/$/, '')))
  const parents = new Set()
  for (const path of untracked) {
    for (let p = dirname(path); p !== '.'; p = dirname(p)) parents.add(p)
  }
  for (const path of touched) {
    check(!parents.has(path) && validPath(path), '变基可能覆盖未跟踪或忽略的文件，请先处理。')
    for (let p = path; p !== '.'; p = dirname(p)) {
      check(!untracked.has(p), '变基可能覆盖未跟踪或忽略的文件，请先处理。')
    }
  }
  return true
}

export async function rebase(repo, s, branch, data, checkout) {
  clean(s)
  let dest = branch
  if (checkout && branch.type === 'remotes') {
    const locals = s.refs.filter(r => r.type === 'heads' && r.upstream === branch.ref)
    check(locals.length <= 1 && (locals[0]?.ref || '') === data.localRef && (locals[0]?.oid || '') === data.localOid, stale)
    dest = locals[0] || branch
  }
  check(dest.ref !== 'refs/heads/' + s.branch, '请选择其他本地或远端分支')
  const onto = checkout ? s.head : branch.oid
  const from = checkout ? dest.oid : s.head
  const replay = await checkRebase(repo, from, onto)
  if (checkout) await repo.switchBranch(s, dest)
  const active = await repo.state({ includeRecent: false })
  check(!active.blocked && active.head === from && active.branch, stale)
  if (!checkout) check(active.branch === s.branch, stale)
  else if (dest.type === 'heads') check(active.branch === dest.name, stale)
  else check(active.refs.some(r => r.type === 'heads' && r.name === active.branch && r.upstream === dest.ref), stale)
  clean(active)
  if (!replay) return { notice: '当前分支已包含这些提交' }
  if (checkout) await checkRebase(repo, from, onto)
  await repo.git(['-c', 'core.editor=true', '-c', 'rebase.updateRefs=false', 'rebase', '--merge',
    '--no-autostash', '--no-fork-point', onto])
  return { notice: '变基完成' }
}

export async function branchWrite(repo, s, op, data) {
  if (op !== 'create') check(data.confirmed === true, '请先确认操作。')
  if (op === 'create' || op === 'worktree' || op === 'createTag') return create(repo, s, op, data)
  const branch = selectedBranch(s, data)
  if (op === 'updateBranch' || op === 'checkoutUpdate') return updateOther(repo, s, branch, data, op === 'checkoutUpdate')
  check(s.branch && s.head, '请先切换到已有提交的本地分支')
  if (op === 'pullRebase' || op === 'pullMerge') {
    if (op === 'pullRebase') clean(s)
    const { remote, ref } = await remoteSource(repo, s, branch)
    const { latest, source } = await fetchBranch(repo, s, remote, ref, branch.ref)
    if (op === 'pullMerge') return repo.integrate('merge', latest, source, { strategy: 'prompt' })
    return rebase(repo, latest, source, data, false)
  }
  return rebase(repo, s, branch, data, op === 'checkoutRebase')
}
