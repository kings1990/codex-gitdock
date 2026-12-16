import { openWorkspace } from './workspace.mjs'

const args = process.argv.slice(2)
const check = args.includes('--check')
const paths = args.filter(arg => arg !== '--check')
const path = paths[0] ?? process.cwd()
try {
  if (paths.some(arg => arg.startsWith('-'))) throw new Error('不支持的参数。用法：npm start -- [--check] [目录]')
  if (paths.length > 1 || !path) throw new Error('每次只能指定一个起始工作目录')
  const { root, repositories } = await openWorkspace(path)
  if (check) console.log(JSON.stringify({ root, repositories }))
  else console.log('GitDock · ' + root + '\n请在 Codex 当前会话右上角打开侧边面板 → 新建标签页（+）→ GitDock。')
} catch (err) {
  console.error('请指定可信的 Git 工作区目录。\n' + err.message)
  process.exitCode = 1
}
