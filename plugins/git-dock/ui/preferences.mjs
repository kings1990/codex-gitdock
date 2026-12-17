const preferenceCache = new Map()
const preferencePatches = new Map()
let globalValues, writePreferences, flushingPreferences

function storageId(key, source) {
  if (key === 'language') return 'git-desk.language'
  if (key === 'stars') return 'git-desk.stars:' + source.root
  if (key === 'draft') return 'git-dock.draft.' + JSON.stringify([source.root, source.branch || source.head])
  return 'git-dock.' + key + (source ? '.' + source.root : '')
}

function localValue(id, key) {
  try {
    const raw = window.localStorage.getItem(id)
    if (!raw) return
    if (key === 'draft') return raw
    if (key === 'language') return ['en', 'zh-CN'].includes(raw) ? raw : undefined
    if (key === 'update') return ['ff', 'merge', 'rebase'].includes(raw) ? raw : undefined
    if (key === 'startup' && raw === 'last') return raw
    if (key === 'tab' || key === 'startup') return ['work', 'log', 'shelf', 'stash'].includes(raw) ? raw : undefined
    if (key === 'log.ref') return ['HEAD', '--all'].includes(raw) ? raw : undefined
    if (key.endsWith('.grouping')) return ['module', 'directory', 'flat'].includes(raw) ? raw : undefined
    if (key === 'stars' || key === 'folds') {
      const list = JSON.parse(raw)
      if (Array.isArray(list) && list.every(v => typeof v === 'string')) return list
      return
    }
    if (key.startsWith('sidebar.') || key === 'history.height') {
      const n = Number(raw)
      if (Number.isInteger(n) && (key === 'history.height' ? n >= 25 && n <= 80 : n >= 0 && n <= 65536)) return n
      return
    }
    if (raw === 'off' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
  } catch {}
}

export function installPreferences(snapshot, request, warn) {
  globalValues = snapshot?.global || {}
  if (!snapshot) return
  let warned = false
  function unavailable() {
    if (!warned) warn()
    warned = true
  }
  if (snapshot.unavailable) unavailable()
  writePreferences = async (revision, changes) => {
    try {
      await request('preferences', { revision, changes })
    } catch {
      unavailable()
    }
  }
  const language = preferenceCache.get(storageId('language'))
  if (language) queuePreference(undefined, 'language', language)
}

function queuePreference(revision, key, value) {
  if (!writePreferences) return
  if (!preferencePatches.has(revision)) preferencePatches.set(revision, {})
  preferencePatches.get(revision)[key] = value
  // Coalesce changes while the host is processing the previous request.
  flushingPreferences ??= Promise.resolve().then(async () => {
    while (preferencePatches.size) {
      const [scope, changes] = preferencePatches.entries().next().value
      preferencePatches.delete(scope)
      await writePreferences(scope, changes)
    }
    flushingPreferences = null
  })
}

export function flushPreferences() {
  return flushingPreferences
}

export function preference(key, value, source) {
  const id = storageId(key, source)
  if (value === undefined) {
    if (preferenceCache.has(id)) return preferenceCache.get(id)
    const stored = source ? source.preferences?.repository : globalValues
    if (stored && Object.hasOwn(stored, key)) return stored[key]
    value = localValue(id, key)
    if (value === undefined || !globalValues) return value
  } else {
    try {
      const storage = window.localStorage
      if (value === '' || value === 0 || (key === 'language' && value === 'auto')) storage.removeItem(id)
      else storage.setItem(id, typeof value === 'string' ? value : JSON.stringify(value))
    } catch {}
  }
  preferenceCache.set(id, value)
  queuePreference(source?.revision, key, value)
  return value
}
