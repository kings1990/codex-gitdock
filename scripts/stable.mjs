import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { githubRepository } from '../plugins/git-dock/versions.mjs'

const [repository, out, source] = process.argv.slice(2)
if (source !== undefined && !/^[a-f0-9]{40}$/.test(source)) throw Error('Invalid source commit')
if (!githubRepository.test(repository) || !out) throw Error('Usage: node scripts/stable.mjs OWNER/codex-gitdock OUTPUT')
const root = fileURLToPath(new URL('../', import.meta.url))
execFileSync(process.execPath, [join(root, 'scripts/version.mjs'), '--check'])
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
const write = (file, data) => writeFileSync(join(out, file), JSON.stringify(data, null, 2) + '\n')
const { version } = read('package.json')
const market = read('.agents/plugins/marketplace.json')
const plugin = 'plugins/git-dock'
const config = read(plugin + '/.mcp.json')
const server = config.mcpServers['git-dock']
server.args = server.args.map(arg => arg.replace('plugins/cache/git-dock-local/', 'plugins/cache/git-dock/'))
market.name = 'git-dock'
market.interface.displayName = 'Codex GitDock'

mkdirSync(out)
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'))
mkdirSync(join(out, '.agents/plugins'), { recursive: true })
write('.agents/plugins/marketplace.json', market)
cpSync(join(root, plugin), join(out, plugin), {
  recursive: true, filter: path => !['.DS_Store', 'node_modules', '.git'].includes(basename(path))
})
cpSync(join(root, 'LICENSE'), join(out, plugin, 'LICENSE'))
write(plugin + '/.mcp.json', config)
write(plugin + '/release.json', { repository, version, source })
