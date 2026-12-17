import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { checkSystemPaths, selection } from './changes.mjs'
import { check, fileInput, pathspec, stale } from './git-utils.mjs'

const diffOptions = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative',
  '--binary', '--full-index', '--src-prefix=a/', '--dst-prefix=b/']
const apply = ['-c', 'apply.ignoreWhitespace=no', 'apply', '--whitespace=nowarn']
const checksum = buffer => createHash('sha256').update(buffer).digest('hex')
const limit = 32 * 1024 * 1024
const shelfDir = repo => join(repo.dir, 'git-desk-shelf')
const missing = '记录已变化或不存在，请刷新后重新选择。'
const split = raw => raw.split('\0').slice(0, -1)
export const staged = f => f.status !== '??' && !f.status.startsWith('.')

function title(message, fallback) {
  if (message === undefined || message === '') return fallback
  if (typeof message !== 'string' || /[\x00-\x1f\x7f]/.test(message) || message.length > 120) {
    throw new Error('请输入 120 字以内的单行说明')
  }
  return message.trim() || fallback
}

async function shelfDirectory(repo, create = false) {
  const dir = shelfDir(repo)
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 })
  const stat = await lstat(dir).catch(err => {
    if (err.code !== 'ENOENT') throw err
  })
  if (!stat) return null
  if (!stat.isDirectory()) throw new Error('搁置目录不是本地目录，请检查 ' + dir)
  return dir
}

async function shelves(repo) {
  const dir = await shelfDirectory(repo)
  if (!dir) return []
  const entries = []
  for (const file of await readdir(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^[a-f0-9]{64}\.patch$/.test(file.name)) continue
    const handle = await open(join(dir, file.name), 'r')
    const id = file.name.slice(0, -6)
    try {
      const header = Buffer.alloc(4096)
      await handle.read(header)
      const end = header.indexOf(10)
      if (end < 0) throw new SyntaxError()
      const { name, date, branch, autoTitle, count } = JSON.parse(header.toString('utf8', 0, end))
      if (![name, date, branch].every(v => typeof v === 'string')) throw new SyntaxError()
      const entry = { id, name, date, branch }
      if (autoTitle === 'shelf' || (autoTitle === 'rollback' && Number.isSafeInteger(count))) {
        entry.autoTitle = autoTitle
        entry.count = count
      }
      entries.push(entry)
    } catch (err) {
      if (!(err instanceof SyntaxError || err instanceof TypeError)) throw err
      entries.push({ id, name: '损坏的搁置记录', autoTitle: 'corrupt', branch: id.slice(0, 8), date: '' })
    } finally { await handle.close() }
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date))
}

async function stashes(repo) {
  const fields = split(await repo.git(['stash', 'list', '-z', '--format=%H%x00%aI%x00%gs']))
  const entries = []
  for (let i = 0; i < fields.length; i += 3) {
    entries.push({ id: fields[i], date: fields[i + 1], name: fields[i + 2], branch: 'stash@{' + entries.length + '}' })
  }
  return entries
}

export async function saved(repo, { kind }) {
  if (kind === 'shelf') return { entries: await shelves(repo) }
  if (kind === 'stash') return { entries: await stashes(repo) }
  throw new Error('未知的保存类型')
}

async function shelfPatch(repo, id) {
  const dir = await shelfDirectory(repo)
  if (!dir || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error(missing)
  const path = join(dir, id + '.patch')
  const info = await lstat(path)
  if (!info.isFile() || info.size > limit + 4096) throw new Error('无效的搁置记录')
  const buffer = await readFile(path)
  if (checksum(buffer) !== id) throw new Error('搁置副本校验失败，未修改工作区')
  const end = buffer.indexOf(10)
  const { partial } = JSON.parse(buffer.toString('utf8', 0, end))
  return { path, patch: buffer.subarray(end + 1), partial }
}

async function patchPaths(repo, input) {
  const raw = await repo.git([...apply, '--numstat', '-z'], { input })
  return split(raw).map(line => line.slice(line.indexOf('\t', line.indexOf('\t') + 1) + 1))
}

async function stashPaths(repo, id) {
  if (!(await stashes(repo)).some(entry => entry.id === id)) throw new Error(missing)
  const parents = (await repo.git(['show', '-s', '--format=%P', id, '--'])).trim().split(' ')
  if (parents.length < 2 || parents.length > 3) throw new Error('无效的储藏记录')
  const [base, index, untracked] = parents
  const paths = new Set()
  for (const hash of [id, index]) {
    const raw = await repo.git(['diff', '--name-only', '--no-renames', '-z', base, hash, '--'])
    for (const path of split(raw)) paths.add(path)
  }
  if (untracked) {
    for (const path of split(await repo.git(['ls-tree', '-rz', '--name-only', untracked]))) paths.add(path)
  }
  return [...paths]
}

export async function preview(repo, { kind, id }) {
  let paths, patch
  if (kind === 'shelf') {
    const record = await shelfPatch(repo, id)
    paths = await patchPaths(repo, record.patch)
    patch = record.patch.toString('utf8')
  } else if (kind === 'stash') {
    paths = await stashPaths(repo, id)
    const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']
    const stagedPatch = await repo.git([...diff, id + '^1', id + '^2', '--'], { preview: true })
    const work = await repo.git([...diff, id + '^2', id, '--'], { preview: true })
    const fresh = await repo.git(['stash', 'show', '-p', '--only-untracked', '--no-ext-diff',
      '--no-textconv', '--no-renames', id], { preview: true })
    patch = (stagedPatch ? 'HEAD → Index\n' + stagedPatch : '') +
      (work ? 'Index → Worktree\n' + work : '') + fresh
  } else throw new Error('未知的保存类型')
  return { paths, patch: patch.slice(0, 240000), truncated: patch.length > 240000 }
}

// A valid Git patch can still lose bytes through clean filters, ident or EOL conversion.
async function checkRoundTrip(repo, files) {
  const paths = files.filter(f => f.regular).map(f => f.path)
  if (!paths.length) return
  const config = async key => (await repo.git(['config', '--get', key], { allow: [1] })).trim().toLowerCase()
  const [raw, normalized, attrs, auto, eol] = await Promise.all([
    repo.git(['hash-object', '--no-filters', '--', ...paths]),
    repo.git(['hash-object', '--', ...paths]),
    repo.git(['check-attr', '-z', 'ident', 'filter', 'working-tree-encoding', 'text', 'crlf', 'eol', '--', ...paths]),
    config('core.autocrlf'), config('core.eol')
  ])
  const unsafe = 'Git 属性可能改变文件内容，请先单独备份并在终端处理。'
  if (raw !== normalized) throw new Error(unsafe)
  const fields = split(attrs)
  const byPath = new Map()
  for (let i = 0; i < fields.length; i += 3) {
    const path = fields[i]
    if (!byPath.has(path)) byPath.set(path, {})
    byPath.get(path)[fields[i + 1]] = fields[i + 2]
  }
  // Clean hashes alone miss LF files which Git will check out as CRLF.
  const autoCRLF = /^(true|yes|on|1)$/.test(auto)
  const checkoutCRLF = autoCRLF || (auto !== 'input' &&
    (eol === 'crlf' || ((!eol || eol === 'native') && process.platform === 'win32')))
  for (const attr of byPath.values()) {
    for (const key of ['ident', 'filter', 'working-tree-encoding']) {
      if (!['unspecified', 'unset'].includes(attr[key])) throw new Error(unsafe)
    }
    const text = attr.text === 'unspecified' ? attr.crlf : attr.text
    if (text === 'unset' || attr.eol === 'lf' || text === 'input') continue
    if (attr.eol === 'crlf' || (checkoutCRLF && (autoCRLF || text !== 'unspecified'))) throw new Error(unsafe)
  }
}

async function makePatch(repo, s, files, indexFile) {
  await checkRoundTrip(repo, files)
  const tracked = files.filter(f => f.status !== '??').map(f => f.path)
  const chunks = []
  let size = 0
  async function append(args, allow = []) {
    const chunk = await repo.git(['diff', ...diffOptions, ...args], { binary: true, allow, indexFile })
    size += chunk.length
    if (size > limit) throw new Error('补丁超过 32 MiB，请分批处理')
    chunks.push(chunk)
  }
  if (tracked.length) await append([...(indexFile ? [] : [s.head]), '--', ...tracked])
  for (const file of files) {
    if (file.status !== '??') continue
    if (file.path === '-') throw new Error('不支持搁置名为 - 的未跟踪文件')
    await append(['--no-index', '--', '/dev/null', file.path], [1])
  }
  const patch = Buffer.concat(chunks)
  const paths = new Set(await patchPaths(repo, patch))
  if (paths.size !== files.length || files.some(f => !paths.has(f.path))) {
    throw new Error('补丁与勾选范围不一致，已停止。')
  }
  await repo.git([...apply, '--reverse', '--check'], { input: patch })
  return patch
}

async function discard(repo, s, files, patch) {
  const latest = await repo.state({ includeRecent: false })
  check(!latest.blocked && latest.revision === s.revision, stale)
  selection(latest, files)
  if (patch) await repo.git([...apply, '--reverse'], { input: patch })
  const index = files.filter(staged)
  if (index.length) await repo.git(['restore', '--staged', '--source=' + s.head, ...pathspec], { input: fileInput(index) })
}

export async function rollbackPart(repo, s, file, content, mode) {
  const dir = await mkdtemp(join(repo.dir, 'git-dock-part-'))
  const indexFile = join(dir, 'index')
  try {
    // Diff against the kept lines without touching the real index.
    const oid = (await repo.git(['hash-object', '-w', '--stdin'], { input: content })).trim()
    await repo.git(['update-index', '-z', '--index-info'], { indexFile, input: mode + ' ' + oid + '\t' + file.path + '\0' })
    const patch = await makePatch(repo, s, [file], indexFile)
    await discard(repo, s, [file], patch)
    return { notice: '已回滚所选行' }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function shelve(repo, s, files, name) {
  const patch = await makePatch(repo, s, files)
  const dir = await shelfDirectory(repo, true)
  const header = { name: name || '未命名搁置', branch: s.branch || s.head.slice(0, 8), date: new Date().toISOString() }
  if (!name) header.autoTitle = 'shelf'
  const buffer = Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), patch])
  const id = checksum(buffer)
  const tmp = join(dir, id + '.partial')
  const handle = await open(tmp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(buffer)
      await handle.sync()
    } finally { await handle.close() }
    await rename(tmp, join(dir, id + '.patch'))
  } catch (err) {
    await unlink(tmp)
    throw err
  }
  // Never remove working changes before the on-disk backup passes verification.
  await shelfPatch(repo, id)
  try {
    await discard(repo, s, files, patch)
  } catch (err) {
    throw new Error('已保留搁置副本，请核对工作区和暂存区。' + err.message)
  }
}

export function stashProblem(s, files) {
  if (!s.head) return '请先完成首次提交'
  if (files.some(f => f.status === '.A')) return '请先处理意向添加文件'
  if (files.some(f => f.status === 'D.')) return '按路径储藏不支持暂存删除，请改用搁置。'
  // Git 2.37 saves the entire index even when stash push receives a pathspec.
  const paths = new Set(files.map(f => f.path))
  if (s.files.some(f => staged(f) && !paths.has(f.path))) {
    return '另有未勾选的暂存项，Git 储藏会包含它们。请改用搁置。'
  }
  return ''
}

export async function park(repo, s, op, data) {
  const files = selection(s, data.files)
  if (op === 'stash') {
    const problem = stashProblem(s, files)
    if (problem) throw new Error(problem)
    await checkRoundTrip(repo, files)
    const include = files.some(f => f.status === '??') ? ['--include-untracked'] : []
    await repo.git(['stash', 'push', ...include, '-m', title(data.message, 'GitDock'),
      '--pathspec-from-file=-', '--pathspec-file-nul'], { input: files.map(f => f.path + '\0').join('') })
    return { notice: '已储藏到 Git Stash' }
  }
  if (!s.head) throw new Error('请先完成首次提交')
  if (files.some(f => f.status === '.A')) throw new Error('请先处理意向添加文件')
  if (op === 'rollback') {
    check(data.confirmed === true, '请确认回滚所选变更')
    check(!files.some(f => f.status === '??'), '不回滚未跟踪文件，请改用搁置')
    // Only remove a rename destination when both sides were selected.
    await repo.markRenames(files)
    const tracked = files.filter(f => f.status !== 'A.' || f.renamedFrom)
    const patch = tracked.length ? await makePatch(repo, s, tracked) : null
    await discard(repo, s, files, patch)
    return { notice: '已回滚所选变更' }
  }
  await shelve(repo, s, files, title(data.message, ''))
  return { notice: '已搁置 ' + files.length + ' 个文件' }
}

export async function restore(repo, s, { kind, id }, expectedFiles) {
  const record = kind === 'shelf' ? await shelfPatch(repo, id) : null
  if (!record && kind !== 'stash') throw new Error('未知的保存类型')
  const paths = record ? await patchPaths(repo, record.patch) : await stashPaths(repo, id)
  checkSystemPaths(paths)
  const affected = new Set(paths)
  // Unlike status, ls-files --others without exclusions also sees ignored collisions.
  const partial = record?.partial && paths.length === 1 &&
    s.files.some(f => f.path === paths[0] && f.regular && f.status === '.M' && !f.reason) &&
    (await repo.git(['hash-object', '--no-filters', '--', paths[0]])).trim() === record.partial
  if (!paths.length || paths.some(p => p.includes('\uFFFD')) || (!partial && s.files.some(f => affected.has(f.path))) ||
      await repo.git(['ls-files', '--others', '-z', '--', ...paths])) {
    throw new Error('恢复路径无效或存在本地变更，请先处理后再恢复')
  }
  if (record) {
    await repo.git([...apply, '--check'], { input: record.patch })
    await repo.git(apply, { input: record.patch })
  } else {
    if (s.files.some(staged)) throw new Error('请先处理暂存区再应用 Git 储藏')
    if (expectedFiles) {
      if (affected.size !== expectedFiles.length || expectedFiles.some(f => !affected.has(f.path))) throw new Error(missing)
    } else if (!s.head || await repo.git(['diff', '--name-only', '-z', id + '^1', s.head, '--', ...paths])) {
      throw new Error('目标文件的基线已经变化，请在终端确认后合并储藏')
    }
    await repo.git(['stash', 'apply', '--index', id])
  }
  return { notice: '已恢复到当前工作区，原记录仍保留' }
}

export async function removeShelf(repo, { id }) {
  const { path } = await shelfPatch(repo, id)
  await unlink(path)
  return { notice: '已删除搁置副本' }
}
