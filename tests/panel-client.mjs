import { spawn } from 'node:child_process'
import { cpSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export function panelClient(home, cwd) {
  const plugin = new URL('../plugins/git-dock/', import.meta.url)
  const read = file => JSON.parse(readFileSync(new URL(file, plugin), 'utf8'))
  const { version } = read('.codex-plugin/plugin.json')
  const { command, args } = read('.mcp.json').mcpServers['git-dock']
  const cache = join(home, '.codex', 'plugins/cache/git-dock-local/git-dock', version)
  cpSync(plugin, cache, { recursive: true })
  const child = spawn(command, args, {
    cwd, env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, '.codex') },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  let id = 0
  const pending = new Map()
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line)
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  })
  const closed = new Promise(resolve => child.on('exit', () => {
    for (const { reject } of pending.values()) reject(new Error('Panel server exited'))
    resolve()
  }))
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }
  function call(params, threadId = 'thread-a') {
    return send('tools/call', { ...params, _meta: { ...params._meta, threadId } })
  }
  function close() {
    child.stdin.end()
    return closed
  }
  return { send, call, close }
}
