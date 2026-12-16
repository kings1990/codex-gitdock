import { openWorkspace } from './workspace.mjs'

const args = process.argv.slice(2)
const check = args.includes('--check')
const paths = args.filter(arg => arg !== '--check')
const path = paths[0] ?? process.cwd()
try {
  if (paths.some(arg => arg.startsWith('-'))) throw new Error('Unsupported option. Usage: npm start -- [--check] [directory]')
  if (paths.length > 1 || !path) throw new Error('Specify only one working directory.')
  const { root, repositories } = await openWorkspace(path)
  if (check) console.log(JSON.stringify({ root, repositories }))
  else console.log('GitDock · ' + root + '\n请在 Codex 当前会话右上角打开侧边面板 → 新建标签页（+）→ GitDock。')
} catch (err) {
  console.error('Specify a trusted Git workspace directory.\n' + err.message)
  process.exitCode = 1
}
