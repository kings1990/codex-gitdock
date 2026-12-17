import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { githubRepository, newer, stableVersion } from '../plugins/git-dock/versions.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { GITHUB_OUTPUT, GITHUB_REF, GITHUB_REPOSITORY, GITHUB_SHA, RELEASE_BUMP } = process.env
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const sync = arg => execFileSync(process.execPath, ['scripts/version.mjs', arg], { cwd: root })
const stable = 'refs/remotes/origin/stable'
const history = 'plugins/git-dock/panel-versions.json'
const readStable = path => JSON.parse(git('show', stable + ':' + path))

function bump(base) {
  const [major, minor, patch] = base.split('.').map(Number)
  if (RELEASE_BUMP === 'major') return [major + 1, 0, 0].join('.')
  if (RELEASE_BUMP === 'minor') return [major, minor + 1, 0].join('.')
  return [major, minor, patch + 1].join('.')
}

function prepare() {
  if (!['patch', 'minor', 'major'].includes(RELEASE_BUMP)) throw Error('Invalid release bump')
  const source = git('rev-parse', 'HEAD')
  if (GITHUB_REF !== 'refs/heads/main' || source !== GITHUB_SHA || !githubRepository.test(GITHUB_REPOSITORY)) {
    throw Error('Unexpected release checkout')
  }
  git('merge-base', '--is-ancestor', source, 'refs/remotes/origin/main')
  git('diff', '--quiet', 'HEAD', '--')
  sync('--check')

  const pkg = JSON.parse(readFileSync(root + 'package.json', 'utf8'))
  let previous
  if (git('branch', '-r', '--list', 'origin/stable')) {
    previous = readStable('plugins/git-dock/release.json')
    if (previous?.repository !== GITHUB_REPOSITORY || !stableVersion.test(previous.version)) {
      throw Error('Unexpected stable marketplace')
    }
  }
  const retry = previous?.source === source
  if (previous?.source && !retry) {
    if (!/^[0-9a-f]{40}$/.test(previous.source)) throw Error('Invalid stable source')
    const common = git('merge-base', source, previous.source)
    if (common === source) return console.log('Already superseded by v' + previous.version)
    if (common !== previous.source) throw Error('Unrelated release histories')
  }

  const base = newer(previous?.version, pkg.version) ? previous.version : pkg.version
  const version = retry ? previous.version : bump(base)
  const tag = 'v' + version
  sync(version)
  // main stays protected. Carry the panel URIs from earlier release-only commits forward.
  if (previous) {
    const versions = new Set([previous.version, ...readStable(history), ...JSON.parse(readFileSync(root + history, 'utf8'))])
    versions.delete(version)
    writeFileSync(root + history, JSON.stringify([...versions]) + '\n')
  }
  git('add', '-u')
  const tree = git('write-tree')
  if (git('tag', '--list', tag)) {
    const ref = 'refs/tags/' + tag
    if (git('log', '-1', '--format=%P', ref) !== source || git('rev-parse', ref + '^{tree}') !== tree) {
      throw Error('Conflicting release tag: ' + tag)
    }
  } else if (retry) {
    throw Error('Missing stable release tag: ' + tag)
  }
  appendFileSync(GITHUB_OUTPUT, 'tag=' + tag + '\ntree=' + tree + '\n')
  console.log('GitDock ' + tag + ' from ' + source)
}

prepare()
