import { preference } from './preferences.mjs'

export function installSettings(getState, apply) {
  const get = id => document.getElementById(id)
  const dialog = get('settingsDialog')
  const form = get('settingsForm')
  const list = get('settingsTabs')
  const tabs = [...list.querySelectorAll('button')]
  const narrow = window.matchMedia?.('(max-width: 560px)')
  function orient() {
    list.setAttribute('aria-orientation', narrow?.matches ? 'horizontal' : 'vertical')
  }
  narrow?.addEventListener?.('change', orient)
  orient()

  function select(active) {
    for (const tab of tabs) {
      tab.tabIndex = tab === active ? 0 : -1
      tab.setAttribute('aria-selected', String(tab === active))
      get(tab.getAttribute('aria-controls')).hidden = tab !== active
    }
    form.scrollTop = 0
  }
  for (const tab of tabs) tab.onclick = () => select(tab)
  list.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const available = tabs.filter(tab => !tab.disabled)
    const index = available.indexOf(event.target)
    const next = {
      ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1,
      Home: 0, End: available.length - 1
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const tab = available[(next + available.length) % available.length]
    select(tab)
    tab.focus()
  }

  function syncOptions() {
    form.elements['diff.sync'].disabled = form.elements['diff.split'].value !== 'true' || form.elements['diff.wrap'].checked
  }
  form.onchange = syncOptions
  get('resetSettings').onclick = () => {
    form.reset()
    syncOptions()
  }
  get('cancelSettings').onclick = get('closeSettings').onclick = () => dialog.close()

  function value(field) {
    if (field.type === 'checkbox') return field.checked
    if (field.name === 'diff.split') return field.value === 'true'
    return field.value
  }

  get('settings').onclick = get('startSettings').onclick = () => {
    const { source, ready } = getState()
    for (const tab of tabs) tab.disabled = !ready && tab !== tabs[0]
    get('gitSettingsTab').disabled = !ready || !source
    get('settingsRepo').textContent = source?.name || ''
    get('settingsRepo').title = source?.root || ''
    form.elements.startup.disabled = !ready
    form.reset()
    const original = new Map()
    for (const field of form.querySelectorAll('[name]')) {
      if (!ready && field.name !== 'language') continue
      if (field.name === 'update' && !source) continue
      const saved = preference(field.name, undefined, field.name === 'update' ? source : undefined)
      if (saved !== undefined && saved !== '') {
        if (field.type === 'checkbox') field.checked = saved
        else field.value = saved
      }
      original.set(field, value(field))
    }
    syncOptions()
    select(tabs[0])
    list.scrollLeft = list.scrollTop = 0
    get('saveSettings').onclick = () => {
      dialog.close()
      const changed = new Set()
      for (const [field, before] of original) {
        const next = value(field)
        if (before === next) continue
        preference(field.name, next, field.name === 'update' ? source : undefined)
        changed.add(field.name)
      }
      if (changed.size) apply(changed)
    }
    dialog.showModal()
  }
}
