import { flushPreferences } from './preferences.mjs'

export function connect(setHostLocale, setTheme) {
  function applyContext(context) {
    if (context?.theme) setTheme(context.theme)
    if (context?.locale) setHostLocale(context.locale)
  }
  const host = window.parent
  let origin = '*', seq = 0, openLinks = false
  const pending = new Map()
  let session = new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(null, '未收到 Codex 面板授权，请重新打开标签页。'), 30000)
    function finish(key, message) {
      clearTimeout(timer)
      if (key) resolve(key)
      else reject(Object.assign(new Error(message || '无法连接到本地项目，请重新打开 GitDock。'), { disconnected: true }))
    }

    window.addEventListener('message', event => {
      const msg = event.data
      if (event.source !== host || msg?.jsonrpc !== '2.0' || (origin !== '*' && event.origin !== origin)) return
      if (msg.method === 'ui/notifications/tool-result') {
        finish(msg.params?._meta?.['git-dock/session'], msg.params?.content?.[0]?.text)
      } else if (msg.method === 'ui/notifications/host-context-changed') {
        applyContext(msg.params)
      } else if (msg.method === 'ui/resource-teardown') {
        Promise.resolve(flushPreferences()).then(() => send({ id: msg.id, result: {} }))
      } else if (!msg.method && pending.has(msg.id)) {
        if (event.origin && event.origin !== 'null') origin = event.origin
        const rpc = pending.get(msg.id)
        pending.delete(msg.id)
        clearTimeout(rpc.timer)
        if (msg.error) rpc.reject(new Error(msg.error.message))
        else rpc.resolve(msg.result)
      }
    })

    rpc('ui/initialize', {
      protocolVersion: '2026-01-26', appInfo: { name: 'GitDock', version: '0.0.1' }, appCapabilities: {}
    }).then(result => {
      openLinks = !!result?.hostCapabilities?.openLinks
      applyContext(result?.hostContext)
      send({ method: 'ui/notifications/initialized', params: {} })
    }).catch(err => finish(null, err.message))
  })

  function send(message) {
    host.postMessage({ jsonrpc: '2.0', ...message }, origin)
  }

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq
      const authorizing = method === 'ui/initialize' || params?.name === 'open_git_dock'
      const slow = ['generateCommitMessage', 'push', 'deleteRemote', 'pullMerge', 'pullRebase', 'checkoutUpdate', 'update', 'cherryPickMany', 'rebase', 'checkoutRebase']
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(authorizing ? '未收到 Codex 面板授权，请重新打开标签页。' : '操作未及时返回，请刷新确认仓库状态，不要重复提交。'))
      }, authorizing ? 15000 : slow.includes(params?.arguments?.op) ? 300000 : 150000)
      pending.set(id, { resolve, reject, timer })
      send({ id, method, params })
    })
  }

  async function call(key, op, data) {
    // The desktop host can discard custom request metadata when forwarding tools/call.
    const result = await rpc('tools/call', {
      name: 'git_dock_ui', arguments: { session: key, op, data }
    })
    if (result?.isError) {
      const error = new Error(result.content?.[0]?.text || 'Git 操作失败')
      error.expired = result._meta?.['git-dock/sessionExpired'] === true
      throw error
    }
    if (!result?._meta?.gitDock) throw new Error('未收到 Git 结果，请刷新确认工作区状态。')
    return result._meta.gitDock
  }

  async function request(op, data) {
    return call(await session, op, data)
  }

  async function reconnect(root) {
    const result = await rpc('tools/call', { name: 'open_git_dock', arguments: {} })
    if (result?.isError) throw new Error(result.content?.[0]?.text || '无法连接到本地项目，请重新打开 GitDock。')
    const key = result?._meta?.['git-dock/session']
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new Error('未收到 Codex 面板授权，请重新打开标签页。')

    // Repository IDs and explicit choices belong to the old session.
    let next = await call(key, 'state', { repoId: 0 })
    const match = root && next.repositories?.find(repo => repo.root === root)
    if (match && match.id !== next.repoId) next = await call(key, 'state', { repoId: match.id })
    session = Promise.resolve(key)
    return next
  }

  function openLink(url) {
    if (openLinks) return rpc('ui/open-link', { url }).then(result => !result?.isError, () => false)
  }

  return { request, reconnect, openLink }
}
