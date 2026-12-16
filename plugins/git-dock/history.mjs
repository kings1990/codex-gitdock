import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { check, hashPattern, validPath } from './git-utils.mjs'

// Read complete records rather than buffering an entire repository's messages.
// A path history must follow renames even across skipped and filtered commits.
async function *records(stream) {
  stream.setEncoding('utf8')
  let rest = '', fields = []
  for await (const chunk of stream) {
    const parts = (rest + chunk).split('\0')
    rest = parts.pop()
    for (const part of parts) {
      if (fields.length >= 7 && hashPattern.test(part) && !fields.pending) {
        yield fields
        fields = []
      }
      if (fields.length >= 7) {
        if (fields.pending) fields.pending--
        else fields.pending = /^[RC]/.test(part.trim()) ? 2 : 1
      }
      fields.push(part)
    }
  }
  if (fields.length >= 7) yield fields
}

export async function history(repo, { ref = 'HEAD', limit = 150, offset = 0, path, query = '', author = '', days = 0 }, env) {
  if (path !== undefined) check(validPath(path), '文件路径无效')
  check(Number.isInteger(limit) && limit > 0 && limit <= 3000 && Number.isSafeInteger(offset) && offset >= 0 &&
    typeof query === 'string' && typeof author === 'string' && Number.isSafeInteger(days) && days >= 0, '历史条数无效')
  if (ref === 'HEAD') {
    if (!(await repo.git(['rev-parse', '--verify', '--quiet', 'HEAD'], { allow: [1] })).trim()) return { rows: [] }
  } else if (ref !== '--all') {
    check((await repo.refs()).some(r => r.ref === ref), '引用不存在，请刷新')
  }
  const follow = path ? ['--follow', '--find-renames', '--name-status', '--no-ext-diff', '--no-textconv'] : []
  const needle = query.trim().toLowerCase()
  const filtered = !!(needle || author || days)
  const skip = !filtered && !path ? offset : 0
  const args = ['--no-pager', '--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--topo-order',
    '-z', '--decorate=short', ...follow, '--format=%H%x00%P%x00%an%x00%aI%x00%D%x00%s%x00' + (needle ? '%B' : ''),
    '--skip=' + skip, ...(!filtered && !path ? ['-n', String(limit + 1)] : []), ref, '--', ...(path ? [path] : [])]
  const child = spawn('git', args, { cwd: repo.root, env, windowsHide: true, timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'] })
  const done = once(child, 'close').catch(() => [null])
  let error = '', historicalPath = path, matched = skip
  child.stderr.on('data', chunk => { if (error.length < 2000) error += chunk })
  const rows = []
  try {
    for await (const fields of records(child.stdout)) {
      const [hash, parents, name, date, refs, subject, message] = fields
      const row = { hash, parents: parents.split(' ').filter(Boolean), author: name, date, refs, subject }
      if (path) {
        for (let i = 7; i < fields.length;) {
          const status = fields[i++].trim()
          const source = /^[RC]/.test(status) ? fields[i++] : undefined
          if (fields[i++] !== historicalPath) continue
          row.path = historicalPath
          if (status.startsWith('R')) row.previousPath = source
          if (source) historicalPath = source
        }
        if (!row.path) continue
      }
      if (author && name !== author || days && Date.now() - Date.parse(date) > days * 86400000) continue
      if (needle && ![hash, name, refs, subject, message].some(v => v.toLowerCase().includes(needle))) continue
      if (matched++ < offset) continue
      if (rows.length === limit) return { rows, more: true }
      rows.push(row)
    }
    const [code] = await done
    check(code === 0, error.trim() || 'Git 操作超时，请刷新并确认实际状态。')
    return { rows, more: false }
  } finally {
    if (child.exitCode === null) child.kill()
  }
}
