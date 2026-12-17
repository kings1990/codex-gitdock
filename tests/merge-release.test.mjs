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
    GITHUB_REPOSITORY: 'example/codex-gitdock', GITHUB_REF: 'refs/heads/main',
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

  function step(script, vars, input) {
    writeFileSync(env.GITHUB_OUTPUT, '')
    execFileSync(process.execPath, ['scripts/' + script + '.mjs'], {
      cwd, env: { ...env, GITHUB_SHA: git('rev-parse', 'HEAD'), ...vars }, input, stdio: 'pipe'
    })
    return Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => line.split('=')))
  }

  function pr(labels = [], overrides = {}) {
    return {
      number: 3, merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: git('rev-parse', 'HEAD'),
      base: { ref: 'main', repo: { full_name: env.GITHUB_REPOSITORY } },
      labels: labels.map(name => ({ name })), ...overrides
    }
  }

  const resolve = pages => step('release-pr', {}, JSON.stringify(pages)).bump
  const prepare = (bump = 'patch', vars = {}) => step('prepare-release', { RELEASE_BUMP: bump, ...vars })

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
  return { git, pr, resolve, prepare, publish, merge, first, version, json }
}

test('Only one exact merged PR into this repository’s main can select a release', t => {
  const { pr, resolve } = fixture(t)
  const unrelated = [
    pr([], { merged_at: null }),
    pr([], { merge_commit_sha: '0'.repeat(40) }),
    pr([], { base: { ref: 'stable', repo: { full_name: 'example/codex-gitdock' } } }),
    pr([], { base: { ref: 'main', repo: { full_name: 'other/codex-gitdock' } } })
  ]
  assert.equal(resolve([[]]), undefined)
  assert.equal(resolve([unrelated]), undefined)
  assert.equal(resolve([unrelated, [pr()]]), 'patch')
  assert.throws(() => resolve([[pr()], [pr([], { number: 4 })]]), /Multiple merged PRs/)
})

test('A new run reads updated PR labels, but publishing reproduces the verified bump', t => {
  const { git, pr, resolve, prepare } = fixture(t)
  assert.equal(resolve([[pr(['bug'])]]), 'patch')
  const bump = resolve([[pr(['Minor'])]])
  assert.equal(bump, 'minor')
  const verified = prepare(bump)
  git('restore', '--staged', '--worktree', '--', '.')
  assert.equal(resolve([[pr(['minor', 'major'])]]), 'major')
  assert.equal(resolve([[pr(['major', 'skip-release', 'minor'])]]), undefined)
  assert.deepEqual(prepare(bump), verified)
})

test('Reject non-main dispatches, mismatched checkouts and invalid increments', t => {
  const { git, prepare, first } = fixture(t)
  assert.throws(() => prepare('minor', { GITHUB_REF: 'refs/heads/feature' }), /Unexpected release checkout/)
  assert.throws(() => prepare('patch', { GITHUB_SHA: '0'.repeat(40) }), /Unexpected release checkout/)
  assert.throws(() => prepare(''), /Invalid release bump/)
  assert.throws(() => prepare('skip-release'), /Invalid release bump/)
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
  assert.deepEqual(prepare('minor'), initial)
  git('restore', '--staged', '--worktree', '--', '.')
  merge()
  const feature = prepare('minor')
  assert.equal(feature.tag, 'v' + [major, minor + 1, 0].join('.'))
  publish(feature)
  merge()
  const breaking = prepare('major')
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
