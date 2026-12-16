import { locales, messages } from './messages.mjs'

const codes = Object.keys(locales)
let locale = 'zh-CN'
let dateFormat

export function resolveLocale(preferences) {
  for (const value of preferences) {
    if (typeof value !== 'string') continue
    const lang = value.toLowerCase().split(/[-_]/, 1)[0]
    if (lang === 'zh') return 'zh-CN'
    if (lang === 'en') return 'en'
  }
  return 'en'
}

export function translate(code, key, ...args) {
  const template = code === 'en' && Object.hasOwn(messages, key) ? messages[key] : key
  return args.length ? template.replace(/\{(\d+)\}/g, (token, i) => args[i] ?? token) : template
}

export function t(key, ...args) {
  return translate(locale, key, ...args)
}

// Only match GitDock response templates. Never rewrite Git output, paths or user-provided titles.
const prefixes = [
  '已新建工作树：{0}',
  '已创建并切换到 {0}', '已切换到 {0}', '已推送至 {0}', 'Git 操作尚未完成：{0}',
  '未切换分支，已恢复原工作区并保留储藏副本。{0}',
  '操作未完成，请检查工作区。变更已备份到储藏：{0}', '已切换分支，但未能完整恢复变更。请检查工作区和储藏：{0}',
  '未更新，已恢复原工作区并保留储藏副本。{0}', '已更新，但未能完整恢复变更。请检查工作区和储藏：{0}',
  '请先处理以下文件的本地变更：{0}', '包含系统文件，已停止操作。请在终端核对：{0}',
  '无法读取变更列表，未覆盖本地数据。请检查 {0}', '无法读取 GitDock 仓库分组，请检查 {0}',
  '分组需为绝对路径组成的二维数组：{0}', '工作区属于多个分组，请检查 {0}',
  '搁置目录不是本地目录，请检查 {0}', '其他 GitDock 窗口正在操作此仓库，请稍后刷新。若异常退出，请检查 {0}'
]

export function formatMessage(code, text) {
  if (!text || code === 'zh-CN') return text
  const count = /^(已提交|已搁置) (\d+) 个文件$/.exec(text)
  if (count) return translate(code, count[1] === '已提交' ? '已提交 {0} 个文件' : '已搁置 {0} 个文件', count[2])
  for (const key of prefixes) {
    const prefix = key.slice(0, -3)
    if (text.startsWith(prefix)) return translate(code, key, text.slice(prefix.length))
  }
  const backup = '已保留搁置副本，请核对工作区和暂存区。'
  if (text.startsWith(backup)) return translate(code, backup) + ' ' + translate(code, text.slice(backup.length))
  return translate(code, text)
}

export function localMessage(text) {
  return formatMessage(locale, text)
}

export function time(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date)
}

export function initLanguage(onChange) {
  const select = document.getElementById('language')
  const key = 'git-desk.language'
  let hostLocale, preference = 'auto'
  // Sandboxed MCP panels may deny access to storage even when reading it.
  try {
    const saved = window.localStorage.getItem(key)
    if (codes.includes(saved)) preference = saved
  } catch {}
  select.add(new Option('', 'auto'))
  for (const code of codes) select.add(new Option(locales[code], code))
  select.value = preference

  function apply() {
    const next = preference === 'auto' ? resolveLocale([hostLocale, ...navigator.languages, navigator.language]) : preference
    if (dateFormat && next === locale) return
    locale = next
    document.documentElement.lang = locale
    dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' })
    select.options[0].text = t('跟随系统')
    document.getElementById('languageCode').textContent = locale === 'zh-CN' ? '中' : 'EN'
    onChange()
  }
  select.onchange = () => {
    preference = select.value
    try {
      if (preference === 'auto') window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, preference)
    } catch {}
    apply()
  }
  window.addEventListener('languagechange', apply)
  apply()
  return value => {
    hostLocale = value
    apply()
  }
}
