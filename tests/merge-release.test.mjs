import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, devNull } from 'node:os'
import { join } from 'node:path'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'GitDock merge '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const entry of ['.agents', 'plugins', 'scripts', 'package.json', 'package-lock.json', 'LICENSE']) {
    cpSync(new URL('../' + entry, import.meta.url), join(cwd, entry), { recursive: true })
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_ALLOW_PROTOCOL: 'file',
    GITHUB_REPOSITORY: 'example/codex-gitdock', GITHUB_EVENT_PATH: join(cwd, '.git/event.json'),
    GITHUB_OUTPUT: join(cwd, '.git/output')
  })
  const run = (...args) => execFileSync(args[0], args.slice(1), { cwd, env, stdio: 'pipe', encoding: 'utf8' }).trim()
  const git = (...args) => run('git', ...args)
  const json = path => JSON.parse(readFileSync(join(cwd, path), 'utf8'))
  const { version } = json('package.json')
  git('init', '-q', '-b', 'main', '--template=')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.org')
  git('add', '.')
  function merge() {
    git('commit', '--allow-empty', '-qm', 'Merged PR')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    return git('rev-parse', 'HEAD')
  }
  const first = merge()

  function prepare(labels = [], overrides = {}, action = 'closed') {
    const pr = { merged: true, base: { ref: 'main' }, merge_commit_sha: git('rev-parse', 'HEAD'),
      labels: labels.map(name => ({ name })), ...overrides }
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ action, pull_request: pr }))
    writeFileSync(env.GITHUB_OUTPUT, '')
    run(process.execPath, 'scripts/prepare-release.mjs')
    return Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => line.split('=')))
  }

  function publish({ tag, tree }) {
    assert.equal(tree, git('write-tree'))
    const source = git('rev-parse', 'HEAD')
    git('tag', tag, git('commit-tree', tree, '-p', source, '-m', tag))
    run(process.execPath, 'scripts/stable.mjs', env.GITHUB_REPOSITORY, 'dist-' + tag, source)
    const dir = 'dist-' + tag
    assert.equal(json(dir + '/plugins/git-dock/release.json').source, source)
    git('add', '-f', dir)
    const stable = git('rev-parse', git('write-tree') + ':' + dir)
    git('update-ref', 'refs/remotes/origin/stable', git('commit-tree', stable, '-m', tag))
    git('restore', '--staged', '--worktree', '--', '.')
  }
  return { git, prepare, publish, merge, first, version, json }
}

test('Release only merged PRs targeting main, honor skip-release and reject mismatched checkouts', t => {
  const { git, prepare, first } = fixture(t)
  assert.ok(!prepare([], {}, 'opened').tag)
  assert.ok(!prepare([], { merged: false }).tag)
  assert.ok(!prepare([], { base: { ref: 'stable' } }).tag)
  assert.ok(!prepare(['major', 'skip-release', 'minor']).tag)
  assert.throws(() => prepare([], { merge_commit_sha: '0'.repeat(40) }), /Unexpected release checkout/)
  assert.equal(git('write-tree'), git('rev-parse', first + '^{tree}'))
  git('checkout', '-qb', 'feature/not-merged')
  git('commit', '--allow-empty', '-qm', 'Not on main')
  assert.throws(() => prepare(), /merge-base --is-ancestor/)
})

test('Publish patch, minor and major releases without rewriting main, losing panel history or bumping twice on retry', t => {
  const { git, prepare, publish, merge, first, version, json } = fixture(t)
  const [major, minor, patch] = version.split('.').map(Number)
  const initial = prepare()
  assert.equal(initial.tag, 'v' + [major, minor, patch + 1].join('.'))
  publish(initial)
  assert.equal(git('rev-parse', 'main'), first)
  assert.equal(json('package.json').version, version)
  assert.deepEqual(prepare(), initial)
  git('restore', '--staged', '--worktree', '--', '.')
  merge()
  const feature = prepare(['minor'])
  assert.equal(feature.tag, 'v' + [major, minor + 1, 0].join('.'))
  publish(feature)
  merge()
  const breaking = prepare(['minor', 'major'])
  assert.equal(breaking.tag, 'v' + (major + 1) + '.0.0')
  const history = json('plugins/git-dock/panel-versions.json')
  assert.ok(history.includes(initial.tag.slice(1)) && history.includes(feature.tag.slice(1)))
  publish(breaking)
  git('checkout', '--detach', first)
  assert.ok(!prepare().tag)
})

test('Stop on an existing conflicting tag without replacing it', t => {
  const { git, prepare, first } = fixture(t)
  const { tag } = prepare()
  git('restore', '--staged', '--worktree', '--', '.')
  git('tag', tag, first)
  assert.throws(() => prepare(), /Conflicting release tag/)
  assert.equal(git('rev-parse', tag), first)
})
