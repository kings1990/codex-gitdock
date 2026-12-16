import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { devNull } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const dist = join(root, 'dist')
const name = 'GitDock-' + version + '.zip'
mkdirSync(dist, { recursive: true })
const temp = mkdtempSync(join(dist, '.build-'))

// Use an isolated Git index so source ZIPs work without a checkout or a separate ZIP utility.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
env.GIT_CONFIG_GLOBAL = devNull
env.GIT_CONFIG_NOSYSTEM = '1'
env.GIT_DIR = join(temp, '.git')
env.GIT_WORK_TREE = root
const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim()

try {
  git('init', '--quiet', '--template=')
  git('add', '--', '.agents/plugins/marketplace.json', '.gitattributes', '.gitignore',
    'docs', 'plugins', 'scripts', 'tests', 'LICENSE', 'README.md', 'README.zh-CN.md',
    'CONTRIBUTING.md', 'CONTRIBUTING.zh-CN.md', 'package.json', 'package-lock.json', 'install')
  // Codex caches only the plugin directory, not the ZIP root.
  git('update-index', '--add', '--cacheinfo', '100644', git('rev-parse', ':LICENSE'), 'plugins/git-dock/LICENSE')
  git('update-index', '--chmod=+x', 'install/linux.sh', 'install/macos.command')
  git('archive', '--format=zip', '--prefix=GitDock/', '--output=' + join(temp, name), git('write-tree'))
  renameSync(join(temp, name), join(dist, name))
  const sha = createHash('sha256').update(readFileSync(join(dist, name))).digest('hex')
  writeFileSync(join(dist, name + '.sha256'), sha + '  ' + name + '\n')
  console.log('dist/' + name, sha)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
