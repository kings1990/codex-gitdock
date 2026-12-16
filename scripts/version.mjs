import { readFileSync, writeFileSync } from 'node:fs'
import { newer, stableVersion } from '../plugins/git-dock/versions.mjs'

const [arg, tag, ...extra] = process.argv.slice(2)
const check = arg === '--check'
const path = name => new URL('../' + name, import.meta.url)
const read = name => readFileSync(path(name), 'utf8')
const pkg = JSON.parse(read('package.json'))
const version = check ? pkg.version : arg
if (!stableVersion.test(version) || extra.length || (tag !== undefined && (!check || tag !== 'v' + version))) {
  throw Error('Expected a stable X.Y.Z version and a matching vX.Y.Z tag')
}
if (version !== pkg.version && !newer(version, pkg.version)) throw Error('Refusing to downgrade')

const changes = new Map()
function replace(file, pattern, count = 1) {
  const source = read(file)
  let matches = 0
  const next = source.replace(pattern, (_, prefix, old, suffix) => {
    matches++
    return prefix + version + suffix
  })
  if (matches !== count) throw Error('Unexpected version fields: ' + file)
  if (next !== source) changes.set(file, next)
}

const field = /("version": ")([^"]+)(")/g
replace('package.json', field)
replace('package-lock.json', /("name": "codex-gitdock",\s*"version": ")([^"]+)(")/g, 2)
replace('plugins/marketplace.json', /("name": "git-dock",\s*"source": "\.\/git-dock",\s*"version": ")([^"]+)(")/)
replace('plugins/git-dock/.codex-plugin/plugin.json', field)
replace('plugins/git-dock/.mcp.json', /(plugins\/cache\/git-dock-local\/git-dock\/)([^/]+)(\/mcp\.mjs)/)
replace('plugins/git-dock/ui/bridge.mjs', /(appInfo: \{ name: 'GitDock', version: ')([^']+)(')/)

const previous = 'plugins/git-dock/panel-versions.json'
const versions = JSON.parse(read(previous))
if (version !== pkg.version && !versions.includes(pkg.version)) {
  changes.set(previous, JSON.stringify([pkg.version, ...versions]) + '\n')
}
if (check && changes.size) throw Error('Version mismatch: ' + [...changes.keys()].join(', '))
for (const [file, text] of changes) writeFileSync(path(file), text)
console.log('Codex GitDock v' + version)
