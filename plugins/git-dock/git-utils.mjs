import { isAbsolute } from 'node:path'

export const pathspec = ['--pathspec-from-file=-', '--pathspec-file-nul']
export const fileInput = files => files.map(f => f.path + '\0').join('')
export const split0 = text => text.split('\0').slice(0, -1)
export const hashPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
export const diffFlags = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '-U4']
export const stale = '仓库或文件已变化，请刷新后重新确认。'
export const validPath = path => typeof path === 'string' && !isAbsolute(path) && !path.includes('\0') &&
  (process.platform !== 'win32' || !/[\\:]|[. ](?:\/|$)/.test(path)) &&
  path.split('/').every(p => p && p !== '.' && p !== '..' && p.toLowerCase() !== '.git')

export function check(condition, message) {
  if (!condition) throw new Error(message)
}

export function descriptors(raw) {
  const fields = split0(raw)
  const files = []
  for (let i = 0; i < fields.length; i += 2) files.push({ path: fields[i + 1], status: fields[i] })
  return files
}

export async function emptyTree(repo) {
  return (await repo.git(['hash-object', '-t', 'tree', '--stdin'])).trim()
}
