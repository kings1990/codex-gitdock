import { createInterface } from 'node:readline'
import { randomBytes } from 'node:crypto'
import { openPanelWorkspace } from './workspace.mjs'
import { isWrite } from './git.mjs'
import { writeClipboard } from './clipboard.mjs'
import { createUpdater } from './updates.mjs'
import { readPreferences, savePreferences } from './preferences.mjs'
import { icons, panelResource, resource, tools, version } from './panel.mjs'

const panels = new Map()
const update = createUpdater({ version })
let writes = 0, installing = false
const sessionKey = 'git-dock/session'
const text = text => [{ type: 'text', text }]

async function call({ name, arguments: args = {}, _meta: meta }) {
  try {
    const thread = meta?.threadId
    if (typeof thread !== 'string' || !thread) throw new Error('请从 Codex 本地项目会话内打开 GitDock。')
    if (name === 'open_git_dock') {
      if (Object.keys(args).length) throw new Error('仓库由当前会话决定，不接受外部路径。')
      const key = randomBytes(32).toString('hex')
      if (panels.size >= 64) panels.delete(panels.keys().next().value)
      panels.set(key, { thread, cwd: process.cwd(), scopes: new Map() })
      return { content: text('请在 GitDock 面板内查看并确认操作。'), _meta: { [sessionKey]: key } }
    }
    if (name === 'git_dock_ui' && !args?.session) {
      throw new Error('未收到面板凭证，请关闭旧标签页并重新打开 GitDock。升级后仍有此提示时，请完全退出并重开桌面端。')
    }
    const panel = panels.get(args.session)
    if (name !== 'git_dock_ui' || !panel || panel.thread !== thread) {
      const error = { isError: true, content: text('面板会话无效，请在当前会话中重新打开 GitDock。') }
      if (name === 'git_dock_ui' && !panel && typeof args.session === 'string' && /^[a-f0-9]{64}$/.test(args.session)) {
        error._meta = { 'git-dock/sessionExpired': true }
      }
      return error
    }
    const { op, data } = args
    if (!data || typeof data !== 'object' || Array.isArray(data) || JSON.stringify(data).length > 2_000_000) {
      throw new Error('无效的面板请求或请求过大。')
    }
    if (op === 'copyText') {
      const copied = await writeClipboard(data.text)
      return { content: [], _meta: { gitDock: { copied } } }
    }
    if (op === 'pluginUpdate') {
      const install = data.action === 'install'
      if (install && (writes || installing)) return { content: [], _meta: { gitDock: { current: version, error: 'busy' } } }
      if (install) installing = true
      try {
        return { content: [], _meta: { gitDock: await update(data) } }
      } finally {
        if (install) installing = false
      }
    }
    // Resolve after the view loads so startup errors can be shown inside the panel.
    if (!panel.workspace) {
      if (op !== 'state') throw new Error('请先读取工作区。')
      panel.workspace = openPanelWorkspace(panel.cwd).catch(err => {
        delete panel.workspace
        throw err
      })
    }
    if (op === 'preferences') return { content: [], _meta: { gitDock: await savePreferences(panel.scopes, data) } }
    const write = isWrite(op)
    if (write && installing) throw Error('GitDock 正在安装更新，请稍后重试。')
    if (write) writes++
    try {
      const result = await (await panel.workspace).execute(op, data)
      if (['state', 'select', 'openWorktree'].includes(op)) result.preferences = await readPreferences(panel.scopes, result)
      return { content: [], _meta: { gitDock: result } }
    } finally {
      if (write) writes--
    }
  } catch (err) {
    return { isError: true, content: text(err.message) }
  }
}

async function handle(method, params) {
  if (method === 'initialize') {
    const requested = params.protocolVersion
    return {
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(requested) ? requested : '2025-06-18',
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'git-dock', title: 'GitDock', version, icons }
    }
  }
  if (method === 'tools/list') return { tools }
  if (method === 'tools/call') return call(params)
  if (method === 'resources/list') return { resources: [resource] }
  if (method === 'resources/templates/list') return { resourceTemplates: [] }
  if (method === 'resources/read') return { contents: [await panelResource(params.uri)] }
  if (method === 'ping') return {}
}

async function respond({ method, id, params }) {
  let response
  try {
    const result = await handle(method, params ?? {})
    response = result ? { result } : { error: { code: -32601, message: 'Method not found' } }
  } catch (err) {
    response = { error: { code: -32602, message: err.message } }
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...response }))
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of lines) {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    continue
  }
  if (request?.id === undefined) continue
  // Only workspace selection changes routing. A slow read must not queue cancellation or other panels.
  const pending = respond(request)
  if (request.params?.arguments?.op === 'select') await pending
}
