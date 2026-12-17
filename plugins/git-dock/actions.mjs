import { lstat, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isUtf8 } from 'node:buffer'
import { isSystemFile } from './changes.mjs'
import { check, emptyTree, hashPattern, split0, stale, validPath } from './git-utils.mjs'
import { staged } from './saved.mjs'
import { checkUnused, historyCommit } from './branch-ops.mjs'

const clean = '请先提交或收起本地变更。'
const protectedHead = '当前提交已在远端跟踪历史中，或上游状态不明。请先抓取核对，已共享提交请用 Revert。'
const regularOnly = '请在终端处理特殊文件、子模块或过大的冲突。'
const confirmed = data => check(data.confirmed === true, '请先确认操作。')
const overlap = (a, b) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/')

export async function mayRewrite(repo, s, data) {
  confirmed(data)
  check(s.branch && s.head, '请先切换到已有提交的本地分支')
  const published = await repo.git(['for-each-ref', '--count=1', '--contains=' + s.head, '--format=%(refname)', 'refs/remotes'])
  check(!published && !s.gone && !(s.upstream && s.ahead === null), protectedHead)
}

async function restoreFile(repo, s, hash, path, detail) {
  const file = detail.files.find(f => f.path === path)
  check(file && validPath(path) && !isSystemFile(path), '此提交没有该文件')
  const source = file.status === 'D' ? detail.range[0] : hash
  const entry = await repo.git(['ls-tree', '-z', source, '--', path])
  check(/^100(644|755) blob /.test(entry) && entry.slice(entry.indexOf('\t') + 1) === path + '\0', regularOnly)
  check(!s.files.some(f => overlap(path, f.path)), clean)
  const existing = await repo.git(['ls-files', '--stage', '-z', '--', path])
  const info = await lstat(join(repo.root, path)).catch(err => {
    if (err.code !== 'ENOENT') throw err
  })
  if (info) {
    check(info.isFile() && /^100(644|755) /.test(existing) && existing.slice(existing.indexOf('\t') + 1) === path + '\0', clean)
    const oid = (await repo.git(['hash-object', '--', path])).trim()
    check(oid === existing.split(' ')[1], clean)
  }
  check(!await repo.git(['ls-files', '--others', '-z', '--', path]), clean)
  await repo.git(['restore', '--source=' + source, '--worktree', '--', path])
  return { notice: '历史版本已恢复到工作区，未暂存。' }
}

export async function resetRange(repo, s, data) {
  check(s.revision === data.revision && !s.blocked && s.branch && s.head, stale)
  check(!s.gone && !(s.upstream && s.ahead === null), protectedHead)
  const hash = await historyCommit(repo, s, data.hash)
  check(hash !== s.head && (await repo.git(['merge-base', hash, s.head], { allow: [1] })).trim() === hash,
    '只能软重置到当前分支的祖先提交。')
  const range = hash + '..' + s.head
  const [all, local, paths] = await Promise.all([
    repo.git(['rev-list', '--count', range]),
    repo.git(['rev-list', '--count', range, '--not', '--remotes']),
    repo.changedPaths(hash, s.head)
  ])
  check(all === local, '撤回范围包含远端跟踪历史中的提交，请使用 Revert。')
  check(![...paths].some(isSystemFile), '系统文件不参与提交')
  return { from: hash, to: s.head }
}

async function resetSoft(repo, s, data) {
  const { from } = await resetRange(repo, s, data)
  const latest = await repo.state({ includeRecent: false })
  check(latest.revision === s.revision && !latest.blocked, stale)
  check(!latest.files.some(f => !f.system || f.status !== '??'), clean)
  await repo.git(['reset', '--soft', from, '--'])
  return { notice: '已软重置，改动保留在暂存区。' }
}

export async function historyAction(repo, s, op, data) {
  confirmed(data)
  if (op === 'resetSoft') return resetSoft(repo, s, data)
  if (op === 'undo') {
    await mayRewrite(repo, s, data)
    const { range, files } = await repo.detail(s.head)
    check(hashPattern.test(range[0]) && !files.some(f => isSystemFile(f.path)), '无法撤销首次提交或包含系统文件的提交。')
    check(!s.files.some(staged), '请先处理暂存区再撤销提交。')
    await repo.git(['reset', '--soft', range[0]])
    return { notice: '已撤销最近提交，改动保留在暂存区。' }
  }
  const { hash } = data
  const detail = await repo.detail(hash)
  if (op === 'restoreFile') return restoreFile(repo, s, hash, data.path, detail)
  check(s.head && s.branch, '请先切换到已有提交的本地分支')
  check(!s.files.some(f => !(f.system && f.status === '??')), clean)
  check(detail.files.length && !detail.files.some(f => isSystemFile(f.path) || !validPath(f.path)), '没有可应用的变更或包含系统文件。')
  const parents = (await repo.git(['show', '-s', '--format=%P', hash, '--'])).trim().split(' ').filter(Boolean)
  const parent = parents[0] || await emptyTree(repo)
  const pick = op === 'cherryPick'
  const conflicts = await repo.incomingConflicts(s, pick ? parent : hash, pick ? hash : parent)
  check(!conflicts.length, clean)
  // Fast-forward merges normally delegate ignored paths to Git; pick and revert cannot.
  for (let i = 0; i < detail.files.length; i += 64) {
    const paths = detail.files.slice(i, i + 64).map(f => f.path)
    check(!await repo.git(['ls-files', '--others', '-z', '--', ...paths]), clean)
  }
  await repo.git([pick ? 'cherry-pick' : 'revert', '--no-edit', ...(parents.length > 1 ? ['-m', '1'] : []), hash])
  return { notice: pick ? '已挑选提交' : '已创建反向提交' }
}

export async function pickMany(repo, s, data) {
  confirmed(data)
  const { hashes } = data
  check(Array.isArray(hashes) && hashes.length > 0 && hashes.length <= 50 &&
    new Set(hashes).size === hashes.length && hashes.every(h => typeof h === 'string' && hashPattern.test(h)), stale)
  for (const hash of hashes) {
    const detail = await repo.detail(hash)
    check(detail.files.length && detail.files.every(f => validPath(f.path) && !isSystemFile(f.path)),
      '没有可应用的变更或包含系统文件。')
  }
  let current = s
  for (const [i, hash] of hashes.entries()) {
    try {
      const next = await repo.state({ includeRecent: false })
      check(!next.blocked && next.revision === current.revision, stale)
      await historyAction(repo, next, 'cherryPick', { hash, confirmed: true })
      current = await repo.state({ includeRecent: false })
      check(!current.blocked && current.branch === s.branch && current.head !== next.head &&
        (await repo.git(['rev-parse', 'HEAD^'])).trim() === next.head, stale)
    } catch (err) {
      throw new Error('Cherry-pick ' + (i + 1) + '/' + hashes.length + ' · ' + hash.slice(0, 9) + '\n' + err.message)
    }
  }
  return { notice: '已挑选提交' }
}

export async function branchAction(repo, s, op, data) {
  confirmed(data)
  const branch = s.refs.find(r => r.type === 'heads' && r.ref === data.ref)
  check(branch && branch.oid === data.oid && !branch.name.startsWith('-'), stale)
  if (data.previous !== undefined) check(data.previous === branch.upstream, stale)
  const current = branch.name === s.branch
  if (!current) await checkUnused(repo, branch)
  if (op === 'renameBranch') {
    check(typeof data.name === 'string' && data.name && !data.name.startsWith('-') &&
      !s.refs.some(r => r.ref === 'refs/heads/' + data.name), '分支名无效')
    await repo.git(['check-ref-format', 'refs/heads/' + data.name])
    await repo.git(['branch', '-m', branch.name, data.name])
    return { notice: '已重命名本地分支' }
  }
  if (op === 'deleteBranch') {
    check(!current && s.branch && s.head &&
      (await repo.git(['merge-base', s.head, branch.oid], { allow: [1] })).trim() === branch.oid,
      '仅可删除已合入当前分支的其他本地分支。')
    await repo.git(['branch', '-d', '--', branch.name])
    return { notice: '已删除本地分支' }
  }
  if (data.upstream === '') {
    await repo.git(['branch', '--unset-upstream', branch.name])
  } else {
    const target = s.refs.find(r => r.type === 'remotes' && r.ref === data.upstream)
    check(target && target.oid === data.upstreamOid, stale)
    await repo.git(['branch', '--set-upstream-to=' + target.ref, branch.name])
  }
  return { notice: '已更新跟踪关系' }
}

const operations = new Map([['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'],
  ['rebase-merge', 'rebase']])
const maxText = 240000

function checkOperation(s, data) {
  check(s.blocked && s.operationToken === data.token && s.revision === data.revision, stale)
  check(!s.operation || operations.has(s.operation), '请在终端完成当前 Git 操作。')
}

export async function conflict(repo, s, data) {
  checkOperation(s, data)
  const { path } = data
  const file = s.files.find(f => f.path === path)
  check(file?.conflict && !file.system && file.reason === '合并冲突' && validPath(path), regularOnly)
  const local = join(repo.root, path)
  check(await realpath(dirname(local)) === dirname(local), regularOnly)
  const entries = split0(await repo.git(['ls-files', '-u', '-z', '--', path]))
  const panes = { base: null, ours: null, theirs: null, work: null, binary: false }
  function decode(bytes) {
    check(bytes.length <= maxText, regularOnly)
    if (bytes.includes(0) || !isUtf8(bytes)) {
      panes.binary = true
      return ''
    }
    return bytes.toString()
  }
  check(entries.length, stale)
  for (const entry of entries) {
    const tab = entry.indexOf('\t')
    const [mode, oid, stage] = entry.slice(0, tab).split(' ')
    check(entry.slice(tab + 1) === path && /^100(644|755)$/.test(mode), regularOnly)
    const key = [null, 'base', 'ours', 'theirs'][stage]
    panes[key] = decode(await repo.git(['cat-file', 'blob', oid], { binary: true }))
  }
  if (file.regular) {
    check((await lstat(local)).size <= maxText, regularOnly)
    panes.work = decode(await readFile(local))
  }
  return panes
}

export async function conflictAction(repo, s, op, data) {
  confirmed(data)
  checkOperation(s, data)
  if (op === 'resolve') {
    const panes = await conflict(repo, s, data)
    const { path, choice, text } = data
    check(['ours', 'theirs', 'edit'].includes(choice), stale)
    checkOperation(await repo.state({ includeRecent: false }), data)
    if (choice === 'edit') {
      check(!panes.binary && panes.work !== null && typeof text === 'string' && !text.includes('\0') &&
        Buffer.byteLength(text) <= maxText && !/^(<{7,}|\|{7,}|={7,}|>{7,})(?:[ \t]|$)/m.test(text), '请检查合并结果并移除冲突标记。')
      await writeFile(join(repo.root, path), text)
    } else if (panes[choice] === null) {
      await repo.git(['rm', '--', path])
      return { notice: '已按删除解决冲突' }
    } else {
      await repo.git(['checkout', '--' + choice, '--', path])
    }
    await repo.git(['add', '--', path])
    return { notice: '已暂存冲突解决结果' }
  }
  const verb = operations.get(s.operation)
  check(verb, '请在终端完成当前 Git 操作。')
  const abort = op === 'abortOperation'
  if (!abort) {
    check(!s.files.some(f => f.conflict || (staged(f) && f.system)), '请先解决全部冲突并检查系统文件。')
  }
  await repo.git(['-c', 'core.editor=true', '-c', 'rebase.updateRefs=false', verb, abort ? '--abort' : '--continue'])
  return { notice: abort ? '已取消当前 Git 操作' : '已继续当前 Git 操作' }
}
