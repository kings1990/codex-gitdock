import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Repository } from '../plugins/git-dock/git.mjs'

const launcher = fileURLToPath(new URL('../plugins/git-dock/launch.mjs', import.meta.url))
const home = homedir() + '/'
const local = launcher.startsWith(home)
const escaped = (local ? launcher.slice(home.length) : launcher).replace(/["$\\`]/g, '\\$&')
const prefix = process.platform === 'darwin' ? 'PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" ' : ''
const command = process.platform === 'win32'
  ? "node '" + launcher.replaceAll("'", "''") + "'"
  : prefix + 'node "' + (local ? '$HOME/' : '') + escaped + '" "$PWD"'
const action = '[[actions]]\nname = "GitDock"\nicon = "run"\ncommand = ' + JSON.stringify(command) + '\n'

async function plan(root) {
  let path = root
  for (const part of ['.codex', 'environments', 'environment.toml']) {
    path = join(path, part)
    const stat = await lstat(path).catch(err => {
      if (err.code !== 'ENOENT') throw err
    })
    if (stat && !(part === 'environment.toml' ? stat.isFile() : stat.isDirectory())) {
      throw new Error('拒绝修改链接或特殊文件：' + path)
    }
  }
  const content = 'version = 1\nname = ' + JSON.stringify(basename(root)) + '\n\n[setup]\nscript = ""\n\n' + action
  const existing = await readFile(path, 'utf8').catch(err => {
    if (err.code !== 'ENOENT') throw err
  })
  if (existing !== undefined && existing !== content) {
    throw new Error('已有环境配置，未覆盖：' + path + '\n请在本地环境中手动添加操作：\n' + action)
  }
  return { root, path, content, create: existing === undefined }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--print') return console.log(command)
  if (!args.length || args.some(arg => !arg || arg.startsWith('-'))) {
    throw new Error('请指定一个或多个可信仓库目录，或用 --print 查看操作命令')
  }
  const roots = new Set()
  for (const arg of args) roots.add((await Repository.open(arg)).root)
  const plans = await Promise.all([...roots].map(plan))
  for (const item of plans) {
    if (item.create) {
      await mkdir(join(item.root, '.codex', 'environments'), { recursive: true })
      await writeFile(item.path, item.content, { flag: 'wx', mode: 0o600 })
    }
    console.log(item.create ? '已创建' : '已配置', item.path)
  }
}

main(process.argv.slice(2)).catch(err => {
  console.error(err.message)
  process.exitCode = 1
})
