import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { openWorkspace } from '../plugins/git-dock/workspace.mjs'
import { Repository } from '../plugins/git-dock/git.mjs'

process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = '/dev/null'
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim()
const launch = fileURLToPath(new URL('../plugins/git-dock/launch.mjs', import.meta.url))
const setup = fileURLToPath(new URL('../scripts/actions.mjs', import.meta.url))

function projects(t) {
  const dir = mkdtempSync(join(tmpdir(), 'GitDock test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const roots = ['group/api', 'group/web', 'unrelated/api'].map(name => {
    const cwd = join(dir, name)
    mkdirSync(join(cwd, 'src'), { recursive: true })
    git(cwd, 'init', '-b', 'main')
    return git(cwd, 'rev-parse', '--show-toplevel')
  })
  const groupsFile = join(dir, 'groups.json')
  writeFileSync(groupsFile, JSON.stringify([roots.slice(0, 2)]))
  return { roots: roots.map(normalize), dir, groupsFile }
}

test('Start sessions in their actual directories and isolate groups and write credentials', async t => {
  const { roots: [a, b, c], groupsFile } = projects(t)
  const one = await openWorkspace(join(a, 'src'), { groupsFile })
  const two = await openWorkspace(b, { groupsFile })
  const other = await openWorkspace(c, { groupsFile })
  assert.equal((await two.execute('state', {})).root, b)
  assert.deepEqual((await other.execute('state', {})).repositories.map(r => r.root), [c])
  const first = await one.execute('state', {})
  assert.equal(first.root, a)
  assert.deepEqual(first.repositories.map(r => r.root), [a, b])
  const second = await one.execute('state', { repoId: 1 })
  assert.equal(second.root, b)
  assert.notEqual(first.revision, second.revision)
  for (const repoId of [c, -1, '1', 2, null]) {
    await assert.rejects(one.execute('state', { repoId }), /无效的工作区编号/)
  }
  await assert.rejects(one.execute('log', {}), /无效的工作区编号/)
  writeFileSync(join(b, 'only-b'), 'b')
  assert.match((await one.execute('diff', { repoId: 1, path: 'only-b' })).patch, /\+b/)
  await assert.rejects(one.execute('diff', { repoId: 0, path: 'only-b' }))
  await assert.rejects(one.execute('commit', {
    repoId: 1, files: (await one.execute('state', { repoId: 1 })).files, revision: first.revision, message: 'wrong target'
  }), /刷新/)
  assert.equal((await one.execute('state', {})).root, a)
  assert.equal((await two.execute('state', {})).root, b)
})

test('Keep linked worktrees in place and serialize cross-process writes without blocking unrelated projects', async t => {
  const { roots: [a, b], dir, groupsFile } = projects(t)
  git(a, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-m', 'initial')
  const linked = join(dir, 'work tree')
  git(a, 'worktree', 'add', '-b', 'task', linked)
  const work = await openWorkspace(linked, { groupsFile })
  const current = await work.execute('state', {})
  assert.equal(current.branch, 'task')
  assert.equal(current.repositories.length, 1)
  assert.equal(current.root, normalize(git(linked, 'rev-parse', '--show-toplevel')))
  const repo = await Repository.open(a)
  const original = repo.change.bind(repo)
  repo.change = async (...args) => {
    const code = [
      "import { Repository } from './plugins/git-dock/git.mjs'",
      'const r = await Repository.open(process.argv[1])',
      "await r.execute('create', { name: 'busy', revision: (await r.state()).revision })"
    ].join('\n')
    assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-e', code, linked],
      { stdio: 'pipe', timeout: 5000 }), /其他 GitDock/)
    const independent = await Repository.open(b)
    await assert.rejects(independent.execute('fetch', { revision: (await independent.state()).revision }), /没有配置远端/)
    return original(...args)
  }
  await assert.rejects(repo.execute('fetch', { revision: (await repo.state()).revision }), /没有配置远端/)
  await work.execute('create', { repoId: 0, revision: current.revision, name: 'free' })
  assert.equal(git(linked, 'branch', '--show-current'), 'free')
  assert.equal(git(a, 'branch', '--show-current'), 'main')
})

test('Direct users to the Codex panel instead of starting a standalone service', t => {
  const { roots: [root] } = projects(t)
  const run = (...args) => execFileSync(process.execPath, [launch, ...args], {
    cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: 5000
  })
  assert.match(run(), /Codex.*侧边面板/)
  assert.throws(() => run('--no-open', root), /Unsupported option/)
})

test('Share a dynamic action across projects without overwriting existing environments or guessing repository roots', t => {
  const { roots: [a, b, c], dir } = projects(t)
  const file = root => join(root, '.codex/environments/environment.toml')
  const invoke = (...args) => execFileSync(process.execPath, [setup, ...args], { encoding: 'utf8', stdio: 'pipe' })
  assert.throws(() => invoke(a, dir))
  assert.equal(existsSync(file(a)), false)
  assert.match(invoke(a, b), /^Created /)
  const env = readFileSync(file(a), 'utf8')
  assert.match(env, /^name = "GitDock"$/m)
  assert.match(invoke(a, b), /^Already configured /)
  assert.equal(readFileSync(file(a), 'utf8'), env)
  const command = root => JSON.parse(readFileSync(file(root), 'utf8').match(/^command = (.+)$/m)[1])
  assert.equal(command(a), command(b))
  const shell = process.platform === 'win32' ? ['powershell.exe', '-NoProfile', '-Command'] : ['/bin/sh', '-c']
  assert.ok(!command(a).includes(a))
  for (const root of [a, b]) {
    const output = execFileSync(shell[0], [...shell.slice(1), command(root) + ' --check'], {
      cwd: join(root, 'src'), encoding: 'utf8'
    })
    assert.equal(JSON.parse(output).root, root)
  }
  assert.throws(() => execFileSync(process.execPath, [launch, '--check'], { cwd: dir, stdio: 'pipe' }))
  mkdirSync(join(c, '.codex/environments'), { recursive: true })
  writeFileSync(file(c), 'version = 1\nname = "existing"\n')
  assert.throws(() => invoke(c), /Refusing to overwrite/)
  assert.equal(readFileSync(file(c), 'utf8'), 'version = 1\nname = "existing"\n')
})

test('Require explicit workspace roots and never fall back to a parent repository for missing members', async t => {
  const { roots: [a, b, c], groupsFile } = projects(t)
  writeFileSync(groupsFile, JSON.stringify([[a, b], [a, c]]))
  await assert.rejects(openWorkspace(a, { groupsFile }), /多个分组/)
  writeFileSync(groupsFile, JSON.stringify([[a, '../other']]))
  await assert.rejects(openWorkspace(a, { groupsFile }), /绝对路径/)
  writeFileSync(groupsFile, JSON.stringify([[a, join(b, 'src'), join(b, 'missing')]]))
  const app = await openWorkspace(a, { groupsFile })
  for (const repoId of [1, 2]) {
    await assert.rejects(app.execute('state', { repoId }))
  }
  assert.equal((await app.execute('state', {})).root, a)
})
