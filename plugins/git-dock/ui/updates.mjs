import { setTip } from './view.mjs'
import { t, time } from './i18n.mjs'

export function createUpdates(request, busy, notify) {
  const get = id => document.getElementById(id)
  const dialog = get('updateDialog')
  const entry = get('pluginUpdates')
  const checkbox = get('autoPlugin')
  const errors = {
    busy: '请等待当前操作完成并保存编辑后再试。',
    check: '暂时无法检查更新，请稍后重试。',
    changed: '发布版本已变化或尚未同步，请重新检查。',
    source: '请确认 Codex CLI 可用，且已从此仓库的 stable 分支安装并启用 GitDock。',
    install: '更新未完成，请检查 Codex 插件列表后重试。',
    recovery: '自动恢复失败，请检查 CODEX_HOME 下的 git-dock 备份目录。'
  }
  let info = {}, pending, error

  function message() {
    if (pending === 'install') return t('正在安装更新…')
    if (pending === 'check' || pending === 'auto') return t('正在检查更新…')
    if (error) return t(errors[error])
    if (info.local) return t('本地安装：请用新版 ZIP 更新原目录，再运行以下命令。')
    if (info.installed) return t('已安装 v{0}，请在新会话中打开 GitDock。若仍显示旧版，请重启 Codex。', info.installed)
    if (info.available) return t(info.skipped ? '已跳过 v{0}' : '发现新版本 v{0}', info.latest)
    return info.checkedAt ? t('已是最新稳定版。') : t('仅在点击「立即更新」后安装。')
  }

  function render() {
    const badge = !!info.available && !info.skipped && !info.installed
    entry.classList.toggle('available', badge)
    setTip(entry, t(badge ? 'GitDock 有新版本' : '关于与更新'))
    get('pluginVersion').textContent = info.current ? 'v' + info.current : ''
    get('pluginSource').textContent = info.repository ? info.repository + ' · ' + t('稳定版') : ''
    get('pluginStatus').textContent = message()
    get('pluginStatus').classList.toggle('error', !!error)
    get('localUpdate').hidden = !info.local
    get('onlineUpdates').hidden = !!info.local || !!info.installed || (!info.current && !error)
    get('pluginLog').hidden = !info.notes
    get('pluginNotes').textContent = info.notes || ''
    checkbox.checked = !!info.auto
    checkbox.disabled = !!pending || info.auto === undefined
    get('checkedPlugin').textContent = info.checkedAt ? t('上次检查：{0}', time(info.checkedAt)) : ''
    get('checkPlugin').disabled = !!pending
    get('skipPlugin').hidden = !badge
    get('installPlugin').hidden = !info.available || !!info.installed || error === 'changed'
    get('skipPlugin').disabled = get('installPlugin').disabled = !!pending
  }

  async function run(action, extra = {}) {
    if (pending) return
    if (action === 'install' && busy()) {
      error = 'busy'
      return render()
    }
    pending = action
    error = null
    render()
    try {
      const result = await request('pluginUpdate', { action, ...extra })
      error = result.error
      if (error !== 'busy' || !info.current) info = result
    } catch {
      error = action === 'install' ? 'install' : 'check'
    } finally {
      pending = null
      render()
      if (action === 'install' && !dialog.open) notify?.(message(), !!error)
    }
  }

  entry.onclick = () => {
    get('pluginLog').open = !!info.available
    dialog.showModal()
  }
  get('closeUpdates').onclick = () => dialog.close()
  get('checkPlugin').onclick = () => run('check')
  get('skipPlugin').onclick = () => run('skip', { version: info.latest })
  get('installPlugin').onclick = () => run('install', { version: info.latest })
  checkbox.onchange = () => run('preference', { auto: checkbox.checked })
  run('auto')
  window.setInterval(() => {
    if (!info.local && !info.installed && !dialog.open) run('auto')
  }, 86400000)
  return render
}
