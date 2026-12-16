import { spawn } from 'node:child_process'
import { win32 } from 'node:path'

function commands(platform, env) {
  if (platform === 'darwin') return [['/usr/bin/pbcopy']]
  if (platform === 'win32') {
    const powershell = win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return [[powershell, '-NoProfile', '-NonInteractive', '-STA', '-Command',
      "$ErrorActionPreference = 'Stop'; $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8); Set-Clipboard -Value ($reader.ReadToEnd())"]]
  }
  const tools = []
  if (platform === 'linux') {
    if (env.WAYLAND_DISPLAY) tools.push(['wl-copy', '--type', 'text/plain;charset=utf-8'])
    if (env.DISPLAY) tools.push(['xclip', '-selection', 'clipboard', '-in'])
  }
  return tools
}

export async function writeClipboard(text, { platform = process.platform, env = process.env, start = spawn } = {}) {
  if (typeof text !== 'string' || !text || text.includes('\0') || Buffer.byteLength(text) > 1024 * 1024) {
    throw Error('无效的复制内容。')
  }
  if (platform === 'darwin') env = { ...env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }
  for (const [file, ...args] of commands(platform, env)) {
    const copied = await new Promise(resolve => {
      // Linux clipboard owners can keep inherited output pipes open after the command exits.
      const child = start(file, args, { env, cwd: platform === 'linux' ? '/' : undefined,
        stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 3000 })
      child.on('error', () => resolve(false))
      child.on('close', code => resolve(code === 0))
      child.stdin.on('error', () => resolve(false))
      child.stdin.end(text)
    })
    if (copied) return true
  }
  return false
}
