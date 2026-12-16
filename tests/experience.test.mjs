import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Repository } from '../plugins/git-dock/git.mjs'
import { openWorkspace } from '../plugins/git-dock/workspace.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { advanceRemote } from './remote.mjs'
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = '/dev/null'

async function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dock-tools-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'repo')
  mkdirSync(root)
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trimEnd()
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const read = path => readFileSync(join(root, path), 'utf8')
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.test')
  write('a', 'one\ntwo\nthree\n')
  write('b', 'base\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  const repo = await Repository.open(root)
  const run = async (op, data = {}) => repo.execute(op, { revision: (await repo.state()).revision, confirmed: true, ...data })
  const select = async (...paths) => (await repo.state()).files.filter(f => paths.includes(f.path))
  const remote = name => {
    git('init', '--bare', '-b', 'main', join(dir, name))
    git('remote', 'add', name, join(dir, name))
    return join(dir, name)
  }
  return { repo, run, select, root, git, read, write, remote }
}

const branchData = async (repo, ref) => {
  const { oid, upstream } = (await repo.state()).refs.find(r => r.ref === ref)
  return { ref, oid, previous: upstream }
}

test('Commit selected lines without including unrelated staged or unstaged edits', async t => {
  const { repo, run, select, write, read, git } = await project(t)
  write('a', 'one\nselected\ntwo\nthree\nkeep\n')
  write('b', 'staged')
  git('add', 'b')
  const { patch } = await repo.diff({ path: 'a', layer: 'work' })
  const files = await select('a')
  const data = { files, layer: 'work', rows: [patch.split('\n').indexOf('+selected')], message: 'part' }
  await assert.rejects(run('commitLines', { ...data, message: '' }))
  assert.equal(git('diff', '--cached', '--name-only'), 'b')
  await run('commitLines', data)
  assert.equal(git('show', 'HEAD:a'), 'one\nselected\ntwo\nthree')
  assert.match(read('a'), /keep/)
  assert.equal(git('diff', '--cached', '--name-only'), 'b')
  assert.equal(git('log', '-1', '--format=%s'), 'part')
})

test('Check out and update a branch while saving tracked edits and retaining untracked files', async t => {
  const { root, repo, run, git, remote, write, select, read } = await project(t)
  const url = remote('origin')
  git('branch', 'side')
  git('push', '-u', 'origin', 'side')
  write('a', 'incoming')
  git('commit', '-am', 'incoming')
  advanceRemote(url, root, 'HEAD', 'side')
  write('b', 'draft')
  write('untracked', 'other')
  const side = await branchData(repo, 'refs/heads/side')
  await run('checkoutUpdate', { ...side, save: await select('b') })
  assert.equal(git('branch', '--show-current'), 'side')
  assert.equal(read('a'), 'incoming')
  assert.equal(read('b'), 'draft')
  assert.equal(read('untracked'), 'other')
})

test('Merge and refresh the push preview after rejection without automatically pushing', async t => {
  const { root, run, git, remote, write } = await project(t)
  const url = remote('origin')
  git('push', '-u', 'origin', 'main')
  git('switch', '-c', 'other')
  write('a', 'other')
  git('commit', '-am', 'remote')
  advanceRemote(url, root, 'HEAD', 'main')
  git('switch', 'main')
  write('b', 'local')
  git('commit', '-am', 'outgoing')
  const target = { remote: 'origin', target: 'main' }
  await assert.rejects(run('pushPreview', target), /不能强推/)
  await run('update', { mode: 'merge' })
  const preview = await run('pushPreview', target)
  assert.equal(preview.commits.length, 2)
  assert.equal(git('--git-dir', url, 'log', '-1', '--format=%s'), 'remote')
})

for (const mode of ['merge', 'rebase']) {
  test('Update with ' + mode + ' reconciles divergent branches and restores confirmed changes without touching unrelated files', async t => {
    const { root, repo, run, git, write, read, select, remote } = await project(t)
    const url = remote('origin')
    git('push', '-u', 'origin', 'main')
    git('switch', '-c', 'incoming')
    write('a', 'upstream\n')
    git('commit', '-am', 'upstream')
    advanceRemote(url, root, 'HEAD', 'main')
    git('switch', 'main')
    write('b', 'local\n')
    git('commit', '-am', 'local')
    write('b', 'draft\n')
    write('scratch', 'untracked')
    const save = await select('b')
    await assert.rejects(run('update', { mode, confirmed: false, save }))
    await assert.rejects(run('update', { mode, save: [] }))
    await run('update', { mode, save })
    assert.equal(read('a'), 'upstream\n')
    assert.equal(read('b'), 'draft\n')
    assert.equal(read('scratch'), 'untracked')
    assert.equal(git('show', 'HEAD:b'), 'local')
    assert.equal(git('show', '-s', '--format=%P').split(' ').length, mode === 'merge' ? 2 : 1)
    assert.ok(git('stash', 'list'))
    assert.ok(!(await repo.state()).blocked)
  })
}

test('Search commit bodies beyond 3,000 entries and page through history and outgoing commits', async t => {
  const { repo, root, git, remote, run } = await project(t)
  const imports = []
  for (let i = 1; i <= 3050; i++) {
    const message = 'subject ' + i + (i === 1 ? '\n\nrare body' : '')
    imports.push('commit refs/heads/long', 'committer Test <test@example.test> ' + (1700000000 + i) + ' +0000',
      'data ' + message.length, message, '')
  }
  execFileSync('git', ['fast-import', '--quiet'], { cwd: root, input: imports.join('\n') + '\n' })
  const ref = 'refs/heads/long'
  assert.equal((await repo.log({ ref, query: 'rare body' })).rows[0].subject, 'subject 1')
  assert.equal((await repo.log({ ref, offset: 3049 })).rows[0].subject, 'subject 1')
  remote('origin')
  const data = { ...await branchData(repo, ref), remote: 'origin', target: 'long' }
  const preview = await run('pushPreview', data)
  assert.equal(preview.count, 3050)
  assert.equal(preview.commits.length, 100)
  const page = await repo.execute('rangeLog', { base: preview.base, tip: preview.tip, offset: 3000 })
  assert.equal(page.commits.length, 50)
  assert.equal(page.commits.at(-1).subject, 'subject 1')
  assert.equal(git('branch', '--show-current'), 'main')
})

test('Include both paths of a staged rename without changing the commit scope', async t => {
  const { repo, git } = await project(t)
  git('mv', 'a', 'renamed')
  const { files } = await repo.state()
  assert.equal(files.find(f => f.path === 'a').renamedTo, 'renamed')
  assert.equal(files.find(f => f.path === 'renamed').renamedFrom, 'a')
})

test('Search and paginate full history, compare arbitrary commits and cherry-pick in order', async t => {
  const { repo, run, git, write } = await project(t)
  git('switch', '-c', 'side')
  write('a', 'changed')
  git('commit', '-am', 'first', '-m', 'hidden [Needle]')
  const a = git('rev-parse', 'HEAD')
  write('b', 'more')
  git('commit', '-am', 'second')
  const b = git('rev-parse', 'HEAD')
  const log = data => repo.execute('log', { limit: 1, ...data })
  assert.equal((await log({ query: '[needle]' })).rows[0].hash, a)
  assert.equal((await log({ offset: 1 })).rows[0].hash, a)
  assert.equal((await log({ query: 'Test', offset: 1 })).rows[0].hash, a)
  assert.deepEqual((await repo.execute('compare', { from: a, to: b })).files.map(f => f.path), ['b'])
  git('switch', 'main')
  await assert.rejects(run('cherryPickMany', { hashes: [a, a] }))
  await assert.rejects(run('cherryPickMany', { hashes: [a, 'bad'] }))
  assert.equal(git('log', '-1', '--format=%s'), 'base')
  await run('cherryPickMany', { hashes: [a, b] })
  assert.equal(git('log', '-2', '--format=%s'), 'second\nfirst')
})

test('Open registered worktrees and protect the main worktree and those with changes or ignored files', async t => {
  const { root, git, write } = await project(t)
  const tree = join(root, '..', 'linked')
  git('worktree', 'add', '-b', 'topic', tree)
  const ws = await openWorkspace(root, { groupsFile: join(root, 'none') })
  const { revision } = await ws.execute('state', {})
  const { trees } = await ws.execute('worktrees', { repoId: 0 })
  const remove = entry => ws.execute('removeWorktree', { repoId: 0, revision, confirmed: true, treeId: entry.id, typed: entry.root })
  const entry = trees.find(v => v.branch === 'topic')
  assert.equal(entry.root, git('-C', tree, 'rev-parse', '--show-toplevel'))
  await assert.rejects(remove(trees[0]))
  await assert.rejects(remove({ ...entry, root: root }))
  const other = await ws.execute('openWorktree', { repoId: 0, treeId: entry.id })
  assert.equal(other.branch, 'topic')
  await assert.rejects(ws.execute('openWorktree', { repoId: 0, treeId: 'bogus' }))
  write('.git/info/exclude', '*.private\n')
  writeFileSync(join(tree, 'keep.private'), 'keep')
  await assert.rejects(remove(entry))
  assert.equal(readFileSync(join(tree, 'keep.private'), 'utf8'), 'keep')
  rmSync(join(tree, 'keep.private'))
  await remove(entry)
  assert.equal((await ws.execute('worktrees', { repoId: 0 })).trees.length, 1)
  await assert.rejects(ws.execute('state', { repoId: other.repoId }))
})

test('Roll back selected lines, restore the shelf independently and detect external edits', async t => {
  const { repo, run, write, read, select, git } = await project(t)
  const { fingerprint } = await repo.state()
  assert.ok(fingerprint)
  assert.equal((await repo.execute('probe', { fingerprint })).changed, false)
  write('a', 'one\nadded\ntwo\nthree\nkeep\n')
  assert.equal((await repo.execute('probe', { fingerprint })).changed, true)
  const { patch } = await repo.diff({ path: 'a', layer: 'work' })
  const data = { layer: 'work', files: await select('a'), rows: [patch.split('\n').indexOf('+added')] }
  await assert.rejects(run('rollbackLines', { ...data, rows: [9999] }))
  await run('rollbackLines', data)
  assert.equal(read('a'), 'one\ntwo\nthree\nkeep\n')
  assert.equal(git('diff', '--cached'), '')
  const { entries } = await repo.execute('saved', { kind: 'shelf' })
  await run('restore', { kind: 'shelf', id: entries[0].id })
  assert.equal(read('a'), 'one\nadded\ntwo\nthree\nkeep\n')
})

test('Cancel only safe phases of the selected job and allow writes after it finishes', async t => {
  const { run, repo, remote } = await project(t)
  remote('origin')
  const original = repo.git
  let release
  const gate = new Promise(resolve => { release = resolve })
  repo.git = async (args, options) => {
    if (args[0] === 'fetch') await gate
    return original(args, options)
  }
  const job = 'test-cancel-123456'
  const { revision } = await repo.state()
  const task = repo.execute('fetch', { revision, job })
  try {
    for (let i = 0; i < 50 && !repo.busy; i++) await delay(10)
    assert.equal((await repo.execute('cancel', { job: 'not-my-job' })).cancelled, false)
    assert.ok((await repo.execute('cancel', { job })).cancelled)
  } finally { release() }
  await assert.rejects(task, /取消/)
  assert.ok(!repo.busy)
  await run('fetch')
})
