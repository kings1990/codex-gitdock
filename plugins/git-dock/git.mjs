import { execFile } from 'node:child_process'
import { history } from './history.mjs'
import { runJob, jobInfo, trackCommand } from './jobs.mjs'
import { worktrees, removeTree } from './trees.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, open, readFile, realpath, unlink } from 'node:fs/promises'
import { basename, dirname, join, normalize, posix } from 'node:path'
import { promisify } from 'node:util'
import { checkSystemPaths, editList, ignored, isSystemFile, organize, selection } from './changes.mjs'
import { park, preview, removeShelf, restore, saved, staged, stashProblem } from './saved.mjs'
import { check, descriptors, diffFlags, fileInput, hashPattern, pathspec, split0, stale, validPath } from './git-utils.mjs'
import { compare, deleteRemote, outgoingCount, push, pushDefaults, pushPreview, rangeDiff, rangeLog } from './sync.mjs'
import { branchWrite, branchWrites, compareWorktree, rebase, selectedBranch } from './branch-ops.mjs'
import { stageLines, workingDiff } from './partial.mjs'
import { editFile, saveFile } from './editing.mjs'
import { commit } from './commit.mjs'
import { generateCommitMessage } from './commit-message.mjs'
import { branchAction, conflict, conflictAction, historyAction, mayRewrite, pickMany, resetRange } from './actions.mjs'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const runFile = promisify(execFile)
const writes = new Set(['commit', 'commitIndex', 'amend', 'undo', 'resetSoft', 'stageLines', 'commitLines', 'rollbackLines', 'removeWorktree', 'cherryPickMany', 'cherryPick', 'revert', 'restoreFile',
  'renameBranch', 'deleteBranch', 'trackBranch', 'saveFile', 'resolve', 'continueOperation', 'abortOperation',
  ...branchWrites, 'deleteRemote', 'fetch', 'switch', 'merge', 'update', 'push', 'list', 'addToVcs', 'unstage', 'deleteFiles',
  'shelve', 'rollback', 'stash', 'restore', 'removeShelf'])
export const isWrite = op => writes.has(op)

function localConflicts(s, conflicts, op = 'switch') {
  if (op === 'merge') return { conflicts, problem: '请先处理以上文件的本地变更，再合并分支。' }
  const available = new Map(s.files.map(f => [f.path, f]))
  const files = conflicts.map(path => available.get(path))
  let problem = ''
  if (files.some(f => !f || f.reason)) problem = '包含已忽略、只读或无法识别的文件，请先手动处理。'
  else if (op === 'update' && files.some(f => f.status === '??')) problem = '未跟踪文件与目标同名，无法自动恢复。'
  else problem = stashProblem(s, files)
  return { conflicts, problem }
}

// A three-way merge can write incoming edits and additions under locally renamed paths.
function mergeDestinations(incoming, added, renames) {
  const directories = new Map()
  for (let i = 0; i < renames.length; i += 3) {
    const from = renames[i + 1], to = renames[i + 2]
    if (incoming.has(from)) incoming.add(to)
    let oldDir = dirname(from), newDir = dirname(to)
    while (oldDir !== '.' && oldDir !== newDir) {
      if (!directories.has(oldDir)) directories.set(oldDir, new Set())
      directories.get(oldDir).add(newDir)
      if (basename(oldDir) !== basename(newDir)) break
      oldDir = dirname(oldDir)
      newDir = dirname(newDir)
    }
  }
  const targets = new Set(added)
  for (const path of added) {
    for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) {
      for (const dest of directories.get(dir) || []) targets.add(posix.join(dest, path.slice(dir.length + 1)))
    }
  }
  return [...targets]
}

async function existingPath(root, path) {
  try {
    await lstat(join(root, path))
    return path
  } catch (err) {
    if (err.code === 'ENOTDIR') return existingPath(root, dirname(path))
    if (err.code !== 'ENOENT') throw err
  }
}

// LC_ALL=C; only offer a retry for a complete overwrite refusal, never for hooks or lock errors.
function overwritePaths(err) {
  if (!err.message.endsWith('\nAborting') ||
      !/^error: (?:Your local changes to the following files|The following untracked working tree files) would be (?:overwritten|removed) by (?:checkout|merge):$/m.test(err.message)) throw err
  const paths = [...err.message.matchAll(/^\t(.+)$/gm)].map(m => m[1])
  if (!paths.length) throw err
  return paths
}

function redact(str) {
  return str.replace(/(\w+:\/\/)[^/\s]+@/g, '$1').replace(/(\w+:\/\/[^\s?#]+)[?#]\S*/g, '$1')
}

function environment() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[key]
  return env
}

function git(cwd, args, { input, allow = [], network = false, preview = false, binary = false, indexFile, hookEnv,
  maxBuffer = preview ? 1024 * 1024 : 32 * 1024 * 1024 } = {}) {
  const env = environment()
  const command = trackCommand(args)
  if (indexFile) env.GIT_INDEX_FILE = indexFile
  if (hookEnv) Object.assign(env, hookEnv)
  return new Promise((resolve, reject) => {
    const child = execFile('git', [
      '--no-pager', '--literal-pathspecs', '-c', 'core.quotePath=false', '-c', 'color.ui=false',
      '-c', 'log.showSignature=false', ...args
    ], { cwd, env, windowsHide: true, encoding: binary ? 'buffer' : 'utf8', timeout: network ? 120000 : 45000, maxBuffer },
    (error, stdout, stderr) => {
      const stopped = command?.end(error?.code ?? 0)
      if (stopped) return reject(stopped)
      if (!error || allow.includes(error.code)) return resolve(stdout)
      if (preview && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve(stdout)
      if (error.killed) return reject(new Error('Git 操作超时，请刷新并确认实际状态。'))
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return reject(new Error('Git 输出过大，请减少操作范围'))
      reject(new Error(redact((String(stderr) || (binary ? '' : stdout) || error.message).trim()).slice(0, 2500)))
    })
    command?.start(child)
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

function parseStatus(raw) {
  const headers = {}
  const files = []
  for (const entry of split0(raw)) {
    if (entry.startsWith('# ')) {
      const space = entry.indexOf(' ', 2)
      headers[entry.slice(2, space)] = entry.slice(space + 1)
      continue
    }
    if (entry.startsWith('? ')) {
      files.push({ path: entry.slice(2), status: '??' })
      continue
    }
    const conflict = entry.startsWith('u ')
    const parts = entry.split(' ')
    const path = parts.slice(conflict ? 10 : 8).join(' ')
    const status = parts[1]
    let reason = ''
    if (conflict) reason = '合并冲突'
    else if (parts[2][0] === 'S') reason = '请在终端处理子模块'
    else if (!status.includes('.')) reason = '含暂存和未暂存两种版本，请先统一版本'
    const dual = !conflict && !status.includes('.') && parts[2][0] !== 'S'
    files.push({ path, status, reason, dual, conflict, index: conflict ? parts.slice(3, 10) : parts[4] + ' ' + parts[7] })
  }
  const ab = /^\+\d+ -\d+$/.test(headers['branch.ab']) ? headers['branch.ab'].split(' ').map(Number) : null
  return {
    head: headers['branch.oid'] === '(initial)' ? '' : headers['branch.oid'],
    branch: headers['branch.head'] === '(detached)' ? '' : headers['branch.head'],
    upstream: headers['branch.upstream'] || '',
    ahead: ab?.[0] ?? null, behind: ab ? Math.abs(ab[1]) : null, files
  }
}

async function annotate(root, files) {
  const seen = new Set()
  const duplicate = new Set()
  for (const file of files) {
    if (seen.has(file.path)) duplicate.add(file.path)
    seen.add(file.path)
  }
  // A literal Git pathspec is still recursive if one side of the change is a directory.
  const collisions = new Set()
  for (const { path } of files) {
    for (let dir = dirname(path); dir !== '.' && dir !== '/'; dir = dirname(dir)) {
      if (seen.has(dir)) {
        collisions.add(dir)
        collisions.add(path)
      }
    }
  }
  for (let i = 0; i < files.length; i += 64) {
    await Promise.all(files.slice(i, i + 64).map(async file => {
      let stamp = 'deleted'
      if (duplicate.has(file.path)) file.reason = '暂存删除后又创建了同名文件，请先处理'
      if (file.path.includes('\uFFFD')) file.reason = '文件名编码不受支持'
      try {
        const s = await lstat(join(root, file.path), { bigint: true })
        file.regular = s.isFile()
        if (file.status === 'D.') file.reason = '暂存删除后磁盘仍有同名文件，请在终端确认取消跟踪。'
        if (!s.isFile() && !s.isSymbolicLink()) file.reason = '目录、子仓库或特殊文件'
        stamp = [s.ino, s.size, s.mtimeNs, s.ctimeNs, s.mode].join(':')
      } catch (err) {
        if (!['ENOENT', 'ENOTDIR'].includes(err.code) || !file.status.includes('D')) file.reason = '文件不可用，请刷新'
      }
      if (collisions.has(file.path)) file.reason = '文件与目录互换涉及其他路径，请在终端处理。'
      file.mixed = ['MM', 'AM'].includes(file.status) && file.reason === '含暂存和未暂存两种版本，请先统一版本' && !!file.regular
      if (isSystemFile(file.path)) {
        file.system = true
        file.reason ||= '系统文件不参与提交'
      }
      file.stamp = digest([file.path, file.status, file.index, stamp])
      // Keep the exact mode and blob for constructing a private index, not the panel payload.
      Object.defineProperty(file, 'index', { enumerable: false })
    }))
  }
}

function fingerprint(s, refs) {
  return digest([s.head, s.branch, s.upstream, refs.map(r => [r.ref, r.oid, r.checkedOut]), s.files.map(f => f.stamp)])
}

export class Repository {
  busy = false
  jobs = new Map()

  static async open(path) {
    const root = (await git(path, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '')
    const [dir, common] = await Promise.all(['--absolute-git-dir', '--git-common-dir'].map(async flag =>
      (await git(root, ['rev-parse', '--path-format=absolute', flag])).replace(/\n$/, '')))
    return new Repository(root, dir, common)
  }

  constructor(root, dir, common) {
    // Git for Windows reports C:/… while Node's realpath and cwd use backslashes.
    this.root = normalize(root)
    this.dir = normalize(dir)
    this.common = normalize(common)
    this.git = (args, opts) => git(this.root, args, opts)
  }

  async status() {
    const raw = await this.git(['status', '--porcelain=v2', '-z', '--branch', '--no-renames',
      '--untracked-files=all', '--ignore-submodules=none'])
    return parseStatus(raw)
  }

  async refs() {
    const format = '%(refname)%00%(symref)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(objectname)%00%(upstream)%00%(push:remotename)%00%(push:remoteref)%00%(push)%00%(if)%(worktreepath)%(then)1%(end)'
    const raw = await this.git(['for-each-ref', '--format=' + format, 'refs/heads', 'refs/remotes', 'refs/tags'])
    const defaults = new Set()
    const refs = raw.split('\n').filter(Boolean).flatMap(line => {
      const [ref, symref, remote, merge, oid, upstream, pushRemote, pushRef, push, checkedOut] = line.split('\0')
      if (symref) {
        if (ref.startsWith('refs/remotes/') && ref.endsWith('/HEAD')) defaults.add(symref)
        return []
      }
      const [, type, ...parts] = ref.split('/')
      const entry = { ref, type, name: parts.join('/'), remote, merge, oid, upstream, pushRemote, pushRef, push }
      if (checkedOut) entry.checkedOut = true
      return [entry]
    })
    for (const r of refs) if (defaults.has(r.ref)) r.isDefault = true
    return refs
  }

  async recentBranches(branch, refs) {
    const others = new Set(refs.filter(r => r.type === 'heads' && r.name !== branch).map(r => r.name))
    if (!others.size) return []
    // Reflogs can be disabled or missing. Never send raw reflog messages to the panel.
    const log = await this.git(['reflog', 'show', '-n', '100', '--format=%gs', 'HEAD', '--']).catch(() => '')
    const recent = []
    for (const line of log.split('\n')) {
      const name = /^checkout: moving from (\S+) to /.exec(line)?.[1]
      if (others.delete(name)) recent.push(name)
      if (recent.length === 6) break
    }
    return recent
  }

  async markRenames(files) {
    if (!files.some(f => f.status === 'D.') || !files.some(f => f.status === 'A.')) return
    const fields = split0(await this.git(['diff', '--cached', '--name-status', '--find-renames', '--diff-filter=R',
      '--no-ext-diff', '--no-textconv', '-z', '--']))
    const byPath = new Map(files.filter(f => !f.reason).map(f => [f.path, f]))
    for (let i = 0; i < fields.length; i += 3) {
      const from = byPath.get(fields[i + 1])
      const to = byPath.get(fields[i + 2])
      if (from?.status !== 'D.' || to?.status !== 'A.') continue
      from.renamedTo = to.path
      to.renamedFrom = from.path
    }
  }

  async state({ includeRecent = true } = {}) {
    const [s, refs, remoteList, pushMode] = await Promise.all([this.status(), this.refs(), this.git(['remote']),
      this.git(['config', '--get', 'push.default'], { allow: [1] })])
    const active = refs.find(r => r.ref === 'refs/heads/' + s.branch)
    const remotes = await Promise.all(remoteList.split('\n').filter(Boolean).map(async name => {
      const [urls, fetchUrls] = await Promise.all([
        this.git(['remote', 'get-url', '--push', '--all', '--', name]),
        this.git(['remote', 'get-url', '--all', '--', name])
      ])
      return { name, target: redact(urls.trim()), id: digest([urls, fetchUrls]) }
    }))
    const remote = active?.remote || ''
    const target = active?.merge?.replace(/^refs\/heads\//, '') || s.branch
    const lists = await organize(this, s.files)
    const defaults = pushDefaults(active, remotes, s.branch, pushMode.trim())
    if (includeRecent) for (const r of refs) {
      if (r.type === 'heads') r.pushDefaults = pushDefaults(r, remotes, r.name, pushMode.trim())
    }
    const gone = !!s.upstream && !refs.some(r => r.ref === active?.upstream)
    const revision = digest([this.root, this.dir, s.head, s.branch, s.upstream, remote, target, remotes, lists, defaults, gone])
    const operation = ['rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START',
      'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].find(f => existsSync(join(this.dir, f)))
    const [recent, pushAhead] = await Promise.all([
      includeRecent ? this.recentBranches(s.branch, refs) : [],
      includeRecent && remotes.some(r => r.name === defaults.pushRemote) ? outgoingCount(this, s, refs, defaults) : null,
      annotate(this.root, s.files)
    ])
    if (includeRecent) await this.markRenames(s.files)
    const unresolved = s.files.some(f => f.conflict)
    const blocked = operation ? 'Git 操作尚未完成：' + operation : unresolved ? '存在未解决的冲突' : ''
    const marker = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].includes(operation)
      ? await this.git(['rev-parse', '--verify', operation])
      : operation === 'rebase-merge' ? await this.git(['rev-parse', '--verify', '-q', 'REBASE_HEAD'], { allow: [1] }) : ''
    const operationToken = blocked ? digest([revision, operation, marker, s.files.map(f => f.stamp)]) : ''
    return { ...s, name: basename(this.root), root: this.root, linked: this.dir !== this.common,
      lists: lists.map(l => l.name), refs, recent, remotes, remote, target, revision, blocked,
      operation, operationToken, gone, pushAhead, fingerprint: includeRecent ? fingerprint(s, refs) : undefined, ...defaults }
  }

  async probe(previous) {
    const [s, refs] = await Promise.all([this.status(), this.refs()])
    await annotate(this.root, s.files)
    return { changed: fingerprint(s, refs) !== previous }
  }

  async log(data) {
    return history(this, data, environment())
  }

  async detail(hash) {
    check(typeof hash === 'string' && hashPattern.test(hash), '提交 ID 无效')
    const meta = await this.git(['show', '-s', '--format=%P%x00%B', hash, '--'])
    const [parents, message] = meta.split('\0')
    const parent = parents.split(' ')[0]
    const range = parent ? [parent, hash] : ['--root', hash]
    const raw = await this.git(['diff-tree', '-r', '--no-commit-id', '--no-renames', '--name-status', '-z', ...range, '--'])
    return { files: descriptors(raw), message: message.trimEnd(), range }
  }

  async diff({ path, hash, previousPath, layer }) {
    let args
    if (hash) {
      const { files, range } = await this.detail(hash)
      check(files.some(f => f.path === path), '此提交没有该文件')
      if (previousPath !== undefined) {
        check(files.some(f => f.path === previousPath && f.status === 'D'), '此提交没有该文件')
        args = ['diff-tree', '-p', '--no-commit-id', ...diffFlags, '-M', ...range, '--', previousPath, path]
      } else args = ['diff-tree', '-p', '--no-commit-id', ...diffFlags, ...range, '--', path]
    } else return workingDiff(this, path, layer)
    const raw = await this.git(args, { preview: true })
    const patch = raw.slice(0, 240000).split('\n', 3500).join('\n')
    return { patch, truncated: patch.length < raw.length || Buffer.byteLength(raw) >= 1024 * 1024 }
  }

  async trash(paths) {
    const options = { timeout: 45000 }
    if (process.platform === 'darwin') {
      const script = `ObjC.import('Foundation')
        function run(paths) {
          for (const path of paths) {
            const url = $.NSURL.fileURLWithPathIsDirectory(path, false)
            if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null)) {
              throw Error('Trash unavailable')
            }
          }
        }`
      return runFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...paths], options)
    }
    if (process.platform === 'linux') return runFile('gio', ['trash', '--', ...paths], options)
    throw new Error('当前系统不支持移入废纸篓')
  }

  async changeFiles(s, op, data) {
    const files = selection(s, data.files)
    if (op === 'addToVcs') {
      check(files.every(f => f.status === '??' || f.status === '.A'), '只能添加未跟踪或标记为新增的文件')
      await this.git(['add', ...pathspec], { input: fileInput(files) })
      return { notice: '已添加到版本控制，尚未提交' }
    }
    if (op === 'unstage') {
      check(files.every(f => f.status.endsWith('.') || f.status === '.A'), '只能取消已暂存的文件')
      await this.git(['reset', '-q', ...pathspec], { input: fileInput(files) })
      return { notice: '已取消暂存，工作区内容未修改' }
    }
    check(data.confirmed === true, '请确认删除文件')
    check(files.every(f => ['??', '.M', '.T'].includes(f.status)), '文件已删除或已暂存，请先检查工作区')
    const paths = []
    for (const file of files) {
      check(validPath(file.path), '文件路径无效')
      const path = join(this.root, file.path)
      const info = await lstat(path)
      check((info.isFile() || info.isSymbolicLink()) && await realpath(dirname(path)) === dirname(path), stale)
      paths.push(path)
    }
    try {
      await this.trash(paths)
    } catch {
      throw new Error('未能全部移入系统废纸篓，请检查工作区和废纸篓。')
    }
    return { notice: '已移入系统废纸篓' }
  }

  async changedPaths(base, target, paths = []) {
    const raw = await this.git(['diff', '--no-renames', '--name-only', '-z', base, target, '--', ...paths])
    return new Set(split0(raw))
  }

  async switchBranch(s, data) {
    const dest = s.refs.find(r => r.ref === data.ref && r.type !== 'tags')
    check(dest && !dest.name.startsWith('-'), '分支不存在，请刷新')
    if (data.oid !== undefined) check(data.oid === dest.oid, stale)
    if (data.strategy === 'smart' || data.strategy === 'stash') {
      const files = selection(s, data.files)
      const changed = await this.changedPaths(s.head, dest.oid, files.map(f => f.path))
      check(files.every(f => changed.has(f.path)), stale)
      return this.withStash('switch', s, dest, data, files)
    }
    check(data.strategy === undefined || data.strategy === 'prompt', '不支持此操作')

    // Git can silently recreate a locally deleted file when the target changes it.
    const deleted = s.files.filter(f => f.status.endsWith('D')).map(f => f.path)
    if (s.head && deleted.length) {
      const changed = await this.changedPaths(s.head, dest.oid, deleted)
      const conflicts = deleted.filter(path => changed.has(path))
      if (conflicts.length && data.strategy === 'prompt') return localConflicts(s, conflicts)
      check(!conflicts.length, '目标分支改动了本地已删除的文件，请先处理。')
    }

    const args = dest.type === 'heads' ? ['--no-guess', dest.name] : ['--track', dest.ref]
    try {
      await this.git(['switch', '--no-overwrite-ignore', ...args])
    } catch (err) {
      if (data.strategy !== 'prompt') throw err
      return localConflicts(s, overwritePaths(err))
    }
    return { notice: '已切换到 ' + dest.name }
  }

  async withStash(op, s, dest, data, files) {
    const update = op === 'update'
    check(data.confirmed === true && data.oid === dest.oid && s.head, stale)
    check(data.strategy !== 'smart' || files.every(f => f.status !== '??'), '未跟踪文件与目标同名，无法自动恢复。')

    // Other worktrees share refs/stash. Never apply or drop an unverified stash@{0}.
    const message = 'GitDock ' + op + ' ' + randomUUID()
    await park(this, s, 'stash', { files, message })
    const { entries } = await saved(this, { kind: 'stash' })
    const backup = entries.find(entry => entry.name.endsWith(': ' + message))
    check(backup, '未找到本次操作的储藏，请核对工作区和储藏。')
    try {
      if (update) {
        const current = await this.state({ includeRecent: false })
        check(current.revision === s.revision && !current.blocked &&
          current.refs.some(r => r.ref === dest.ref && r.oid === dest.oid), stale)
        await this.integrate(op, current, dest, {})
      } else {
        await this.change('switch', { revision: s.revision, ref: dest.ref, oid: dest.oid })
      }
    } catch (err) {
      try {
        await this.change('restore', { revision: s.revision, kind: 'stash', id: backup.id })
      } catch (restoreError) {
        throw new Error('操作未完成，请检查工作区。变更已备份到储藏：' + backup.id + '\n' + err.message + '\n' + restoreError.message)
      }
      const notice = update ? '未更新，已恢复原工作区并保留储藏副本。' : '未切换分支，已恢复原工作区并保留储藏副本。'
      throw new Error(notice + '\n' + err.message)
    }
    if (data.strategy === 'stash') return { notice: '已切换分支，冲突文件的本地变更已保留在「储藏」。' }
    try {
      const next = await this.state({ includeRecent: false })
      const active = next.refs.find(r => r.ref === 'refs/heads/' + next.branch)
      const target = dest.type === 'heads' ? active?.ref : active?.upstream
      check(!next.blocked && next.head === dest.oid && target === dest.ref && (!update || next.branch === s.branch), stale)
      await restore(this, next, { kind: 'stash', id: backup.id }, files)
    } catch (err) {
      const notice = update ? '已更新，但未能完整恢复变更。请检查工作区和储藏：' : '已切换分支，但未能完整恢复变更。请检查工作区和储藏：'
      throw new Error(notice + backup.id + '\n' + err.message)
    }
    return { notice: update ? '已更新并恢复变更，储藏副本已保留。' : '已切换分支并恢复变更，储藏副本已保留。' }
  }

  async incomingConflicts(s, base, oid) {
    const fastForward = base === s.head
    if (fastForward && !s.files.length) return []
    // Git can silently recreate an unstaged deletion. Compare the incoming side, not local-only commits.
    const incoming = await this.changedPaths(base, oid)
    const paths = new Set()
    if (!fastForward) {
      // Git 2.37's ort strategy can overwrite ignored files despite --no-overwrite-ignore.
      const [added, renames] = await Promise.all([
        this.git(['diff', '--no-renames', '--diff-filter=A', '--name-only', '-z', s.head, oid, '--']),
        this.git(['diff', '--find-renames', '--diff-filter=R', '--name-status', '-z', base, s.head, '--'])
      ])
      const targets = mergeDestinations(incoming, split0(added).filter(path => incoming.has(path)), split0(renames))
      checkSystemPaths(incoming)
      for (let i = 0; i < targets.length; i += 64) {
        const batch = targets.slice(i, i + 64)
        const existing = (await Promise.all(batch.map(path => existingPath(this.root, path)))).filter(Boolean)
        if (!existing.length) continue
        const others = await this.git(['ls-files', '--others', '--directory', '--no-empty-directory', '-z', '--', ...existing])
        for (const path of split0(others)) paths.add(path)
      }
    }
    for (const file of s.files) if (incoming.has(file.path)) paths.add(file.path)
    return [...paths].sort()
  }

  async integrate(op, s, source, data) {
    const { oid, ref } = source
    const update = op === 'update'
    const smart = data.strategy === 'smart'
    check(data.strategy === undefined || data.strategy === 'prompt' || (update && smart), '不支持此操作')
    if (smart) check(data.confirmed === true && data.oid === oid && data.ref === ref, stale)
    const base = (await this.git(['merge-base', s.head, oid], { allow: [1] })).trim()
    if (base === oid) {
      check(!smart, stale)
      return { notice: update ? '已抓取远端引用，当前分支已包含上游提交' : '当前分支已包含这些提交' }
    }
    const fastForward = base === s.head
    check(!update || fastForward, '已抓取远端引用，但当前分支与上游已分叉，无法快进更新。')
    check(hashPattern.test(base), '两个分支没有共同祖先，无法合并。')
    check(fastForward || !s.files.some(staged), '分支已分叉，合并可能创建提交。请先提交或取消暂存已有变更。')

    const conflicts = await this.incomingConflicts(s, base, oid)
    if (smart) {
      const files = selection(s, data.files)
      const paths = new Set(conflicts)
      check(files.length === paths.size && files.every(f => paths.has(f.path)), stale)
      return this.withStash(op, s, source, data, files)
    }
    const prompt = paths => ({ ...localConflicts(s, paths, op), ref, oid })
    if (conflicts.length) {
      if (data.strategy === 'prompt') return prompt(conflicts)
      throw new Error('请先处理以下文件的本地变更：\n' + conflicts.join('\n'))
    }

    // Pin the reviewed commit and forbid a merge commit on the fast path even with merge.ff=false.
    const args = ['merge', '--no-edit', '--no-autostash', '--no-overwrite-ignore', '--no-squash', '--commit']
    if (fastForward) args.push('--ff-only')
    else {
      const kind = source.type === 'heads' ? 'branch' : 'remote-tracking branch'
      args.push('-m', `Merge ${kind} '${source.name}' into ${s.branch}`)
    }
    try {
      await this.git([...args, oid])
    } catch (err) {
      if (data.strategy !== 'prompt' || !fastForward) throw err
      return prompt(overwritePaths(err))
    }
    return { notice: update ? '已更新，未产生合并提交' : '分支合并完成' }
  }

  async withSavedChanges(s, data, target, run) {
    if (data.save === undefined) return run(s)
    check(data.confirmed === true && s.head && s.branch, stale)
    const files = selection(s, data.save)
    check(files.every(f => f.status !== '??') && files.length === s.files.filter(f => f.status !== '??').length, stale)
    const message = 'GitDock smart ' + randomUUID()
    await park(this, s, 'stash', { files, message })
    const { entries } = await saved(this, { kind: 'stash' })
    const backup = entries.find(entry => entry.name.endsWith(': ' + message))
    check(backup, '未找到本次操作的储藏，请核对工作区和储藏。')
    let result
    try {
      const clean = await this.state({ includeRecent: false })
      check(!clean.blocked && clean.revision === s.revision && clean.files.every(f => f.status === '??'), stale)
      result = await run(clean)
      const next = await this.state({ includeRecent: false })
      const active = next.refs.find(r => r.ref === 'refs/heads/' + next.branch)
      check(!next.blocked && active && (target.type === 'remotes' ? active.upstream === target.ref : next.branch === target.name), stale)
      await restore(this, next, { kind: 'stash', id: backup.id }, files)
    } catch (err) {
      if (!result) {
        try {
          const latest = await this.state({ includeRecent: false })
          check(!latest.blocked && latest.revision === s.revision, stale)
          await restore(this, latest, { kind: 'stash', id: backup.id })
        } catch {
          throw new Error('操作未完成，请检查工作区。变更已备份到储藏：' + backup.id + '\n' + err.message)
        }
        throw new Error('未更新，已恢复原工作区并保留储藏副本。\n' + err.message)
      }
      throw new Error('已更新，但未能完整恢复变更。请检查工作区和储藏：' + backup.id + '\n' + err.message)
    }
    return result.conflicts ? result : { ...result, notice: '已更新并恢复变更，储藏副本已保留。' }
  }

  async fetchAll() {
    await this.git(['fetch', '--all', '--no-recurse-submodules'], { network: true })
  }

  async change(op, data) {
    const s = await this.state({ includeRecent: false })
    check(s.revision === data.revision, stale)
    if (['resolve', 'continueOperation', 'abortOperation'].includes(op)) return conflictAction(this, s, op, data)
    check(!s.blocked, s.blocked)
    if (op === 'saveFile') return saveFile(this, s, data)
    if (op === 'amend') await mayRewrite(this, s, data)
    if (['commit', 'commitIndex', 'amend'].includes(op)) return commit(this, s, op, data)
    if (op === 'commitLines') {
      const { message } = data
      check(data.confirmed === true && typeof message === 'string' && message.trim() && !message.includes('\0') &&
        message.length <= 10000, '请输入有效的提交信息')
      const [file] = selection(s, data.files)
      check(['.M', '??'].includes(file.status) && data.layer === 'work', stale)
      const { index } = await stageLines(this, s, data, false, true)
      const next = await this.state({ includeRecent: false })
      const selected = next.files.find(f => f.path === file.path)
      check(!next.blocked && next.revision === s.revision && selected?.index === index, stale)
      return commit(this, next, 'commitIndex', { message, files: [selected] })
    }
    if (op === 'stageLines' || op === 'rollbackLines') return stageLines(this, s, data, op === 'rollbackLines')
    if (op === 'cherryPickMany') return pickMany(this, s, data)
    if (op === 'removeWorktree') return removeTree(this, data)
    if (['undo', 'resetSoft', 'cherryPick', 'revert', 'restoreFile'].includes(op)) return historyAction(this, s, op, data)
    if (['renameBranch', 'deleteBranch', 'trackBranch'].includes(op)) return branchAction(this, s, op, data)
    if (op === 'push') return push(this, s, data)
    if (['addToVcs', 'unstage', 'deleteFiles'].includes(op)) return this.changeFiles(s, op, data)
    if (op === 'list') return editList(this, s, data)
    if (['shelve', 'rollback', 'stash'].includes(op)) return park(this, s, op, data)
    if (op === 'restore') return restore(this, s, data)
    if (op === 'removeShelf') return removeShelf(this, data)
    if (op === 'fetch') {
      check(s.remotes.length, '没有配置远端仓库')
      await this.fetchAll()
      return { notice: '已抓取远端引用，工作区未更改' }
    }
    if (['rebase', 'checkoutRebase', 'checkoutUpdate', 'pullRebase'].includes(op) && data.save !== undefined) {
      const branch = selectedBranch(s, data)
      const target = op.startsWith('checkout') ? branch : { name: s.branch }
      return this.withSavedChanges(s, data, target, clean => branchWrite(this, clean, op, data))
    }
    if (branchWrites.includes(op)) return branchWrite(this, s, op, data)
    if (op === 'deleteRemote') return deleteRemote(this, s, data)
    if (op === 'switch') return this.switchBranch(s, data)
    if (op === 'merge') {
      check(s.branch && s.head, '请先切换到已有提交的本地分支')
      const source = s.refs.find(r => r.ref === data.ref && (r.type === 'heads' || r.type === 'remotes'))
      check(source && source.ref !== 'refs/heads/' + s.branch, '请选择其他本地或远端分支')
      check(hashPattern.test(source.oid) && source.oid === data.oid, stale)
      return this.integrate(op, s, source, data)
    }
    if (op === 'update') {
      check(s.branch && s.head, '当前没有可同步的本地分支')
      check(s.remote && s.upstream, '请先设置上游分支')
      check(s.remotes.some(r => r.name === s.remote && !r.name.startsWith('-')), '请选择有效远端')
      const mode = data.mode ?? 'ff'
      check(mode === 'ff' || (['merge', 'rebase'].includes(mode) && data.confirmed === true && data.strategy !== 'smart'), stale)
      await this.git(['fetch', '--no-recurse-submodules', '--', s.remote], { network: true })
      const latest = await this.state({ includeRecent: false })
      const active = latest.refs.find(r => r.ref === 'refs/heads/' + latest.branch)
      const source = latest.refs.find(r => r.ref === active?.upstream)
      check(latest.revision === s.revision && !latest.blocked && source && hashPattern.test(source.oid), stale)
      // A deleted upstream can leave a tracking ref. Check Git's merge candidates, not the first FETCH_HEAD entry.
      const fetched = await readFile(join(this.dir, 'FETCH_HEAD'), 'utf8')
      check(fetched.split('\n').some(line => line.startsWith(source.oid + '\t\t')), '未抓取到当前分支的上游，请检查远端分支和抓取配置。')
      if (mode === 'ff') return this.integrate(op, latest, source, data)
      return this.withSavedChanges(latest, data, { name: latest.branch }, clean => {
        check(clean.refs.some(r => r.ref === source.ref && r.oid === source.oid), stale)
        if (mode === 'rebase') return rebase(this, clean, source, data, false)
        return this.integrate('merge', clean, source, { strategy: 'prompt' })
      })
    }
    throw new Error('不支持此操作')
  }

  async withWriteLock(op, data) {
    // Linked worktrees have separate indexes but share refs and remote settings.
    const lock = join(this.common, 'git-desk.write.lock')
    let handle
    try {
      handle = await open(lock, 'wx', 0o600)
    } catch (err) {
      if (err.code === 'EEXIST') throw new Error('其他 GitDock 窗口正在操作此仓库，请稍后刷新。若异常退出，请检查 ' + lock)
      throw err
    }
    try {
      await handle.writeFile(String(process.pid))
      const current = await Repository.open(this.root)
      check(current.root === this.root && current.dir === this.dir && current.common === this.common, stale)
      return await this.change(op, data)
    } finally {
      await handle.close()
      await unlink(lock)
    }
  }

  async execute(op, data = {}) {
    if (op === 'job' || op === 'cancel') return jobInfo(this, data.job, op === 'cancel')
    return runJob(this, op, data.job, () => this.dispatch(op, data))
  }

  async dispatch(op, data) {
    if (op === 'worktrees') return worktrees(this)
    if (op === 'probe') return this.probe(data.fingerprint)
    if (op === 'state') return this.state()
    if (op === 'diff') return this.diff(data)
    if (op === 'generateCommitMessage') return generateCommitMessage(this, data)
    if (op === 'editFile') return editFile(this, await this.state({ includeRecent: false }), data)
    if (op === 'log') return this.log(data)
    if (op === 'detail') return this.detail(data.hash)
    if (op === 'moduleRoots') {
      check(typeof data.hash === 'string' && hashPattern.test(data.hash), '提交 ID 无效')
      const paths = split0(await this.git(['ls-tree', '-r', '--name-only', '-z', data.hash, '--']))
      return { roots: paths.filter(path => posix.basename(path) === 'pom.xml').map(path => posix.dirname(path)) }
    }
    if (op === 'ignored') return ignored(this)
    if (op === 'saved') return saved(this, data)
    if (op === 'preview') return preview(this, data)
    if (op === 'compare') return compare(this, data)
    if (op === 'resetPreview') {
      const range = await resetRange(this, await this.state({ includeRecent: false }), data)
      return compare(this, range)
    }
    if (op === 'compareWorktree') return compareWorktree(this, data)
    if (op === 'rangeDiff') return rangeDiff(this, data)
    if (op === 'rangeLog') return rangeLog(this, data)
    if (op === 'pushPreview') return pushPreview(this, data)
    if (op === 'conflict') return conflict(this, await this.state({ includeRecent: false }), data)
    check(isWrite(op), '不支持此操作')
    check(!this.busy, '正在执行其他 Git 操作')
    this.busy = true
    try {
      return await this.withWriteLock(op, data)
    } finally {
      this.busy = false
    }
  }
}
