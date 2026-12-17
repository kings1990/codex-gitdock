import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { isUtf8 } from 'node:buffer'
import { selection } from './changes.mjs'
import { rollbackPart } from './saved.mjs'
import { check, diffFlags, emptyTree, stale, validPath } from './git-utils.mjs'

const unsupported = '仅支持完整预览的普通 UTF-8 文本变更，请按文件处理其他类型。'

export async function workingDiff(repo, path, layer) {
  check(validPath(path), '文件路径无效')
  const { files, head } = await repo.status()
  const file = files.find(f => f.path === path)
  check(file, '文件已不在变更列表中，请刷新')
  return fileDiff(repo, head, file, layer || (file.dual ? 'index' : 'all'))
}

export async function readFileDiff(repo, head, file, source, maxBuffer) {
  const { path } = file
  let args
  if (source === 'index') {
    args = ['diff', ...diffFlags, '--cached', '--', path]
  } else if (file.status === '??' || file.status === '.A') {
    const info = await lstat(join(repo.root, path))
    check(info.isFile() || info.isSymbolicLink(), '特殊文件不支持预览')
    args = ['diff', '--no-index', ...diffFlags, '--', '/dev/null', './' + path]
  } else {
    args = ['diff', ...diffFlags, ...(source === 'work' ? [] : [head || await emptyTree(repo)]), '--', path]
  }
  return repo.git(args, { allow: args.includes('--no-index') ? [1] : [], binary: true, preview: true, maxBuffer })
}

export async function fileDiff(repo, head, file, source) {
  const raw = await readFileDiff(repo, head, file, source)
  const text = raw.toString()
  const patch = text.slice(0, 240000).split('\n', 3500).join('\n')
  const truncated = patch.length < text.length || raw.length >= 1024 * 1024
  const complete = !truncated && isUtf8(raw) && !raw.includes(0)
  const editable = complete && source !== 'index' && !/^Binary files /m.test(patch)
  const patchId = complete ? createHash('sha256').update(raw).digest('hex') : undefined
  return { patch, patchId, truncated, layer: source, editable, selectable: complete && /^@@ /m.test(patch) &&
    !/^(old mode |new mode |deleted file mode )/m.test(patch) }
}

// Rebuild the selected version from the old blob and this server's diff. The panel
// sends line numbers only, never paths in patch headers or replacement contents.
function selectedText(original, patch, rows, undo) {
  check(Array.isArray(rows) && rows.length && rows.every(Number.isSafeInteger), stale)
  const wanted = new Set(rows)
  check(wanted.size === rows.length, stale)
  const lines = patch.split('\n')
  const source = original.match(/[^\n]*\n|[^\n]+$/g) || []
  const result = []
  let cursor = 0, started = false
  for (const [i, line] of lines.entries()) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+/.exec(line)
    if (hunk) {
      const at = Number(hunk[1]) - (hunk[2] === '0' ? 0 : 1)
      check(cursor <= at && at <= source.length, stale)
      result.push(source.slice(cursor, at).join(''))
      cursor = at
      started = true
      continue
    }
    if (!started || !line || line.startsWith('\\')) continue
    const sign = line[0]
    const value = line.slice(1) + (lines[i + 1]?.startsWith('\\') ? '' : '\n')
    if (sign !== '+') check(value === source[cursor++], stale)
    if (sign === ' ') result.push(value)
    else {
      check(sign === '-' || sign === '+', stale)
      const apply = wanted.delete(i) !== undo
      if (apply === (sign === '+')) result.push(value)
    }
  }
  check(!wanted.size, stale)
  result.push(source.slice(cursor).join(''))
  check(!result.some((part, i) => part && !part.endsWith('\n') && result.slice(i + 1).some(Boolean)), unsupported)
  return result.join('')
}

async function originalText(repo, head, path) {
  const info = head ? await repo.git(['ls-tree', '-z', head, '--', path])
    : await repo.git(['ls-files', '--stage', '-z', '--', path])
  const mode = info.slice(0, 6)
  check(['100644', '100755'].includes(mode), unsupported)
  const oid = info.split('\t')[0].split(' ')[head ? 2 : 1]
  const bytes = await repo.git(['cat-file', 'blob', oid], { binary: true })
  check(isUtf8(bytes) && !bytes.includes(0), unsupported)
  return { mode, text: bytes.toString() }
}

export async function partialEntry(repo, s, file, partial) {
  check(s.head && file.regular && ['.M', 'M.'].includes(file.status), unsupported)
  const { patch, patchId, selectable } = await fileDiff(repo, s.head, file, 'all')
  check(selectable && patchId === partial?.patchId, stale)
  const { mode, text } = await originalText(repo, s.head, file.path)
  const content = selectedText(text, patch, partial.rows, false)
  const hash = (await repo.git(['hash-object', '-w', '--stdin'], { input: content })).trim()
  return mode + ' ' + hash
}

export async function stageLines(repo, s, { files, layer, rows, confirmed }, rollback = false, forCommit = false) {
  const selected = selection(s, files, { allowMixed: true })
  const [file] = selected
  const undo = layer === 'index'
  check(confirmed && selected.length === 1 && file.regular && (undo || layer === 'work'), unsupported)
  check((undo ? ['M.', 'MM', 'A.', 'AM'] : ['.M', 'MM', 'AM', '??']).includes(file.status), unsupported)
  const path = file.path
  const { patch, selectable } = await workingDiff(repo, path, layer)
  check(selectable, unsupported)
  const added = undo ? file.status.startsWith('A') : file.status === '??'
  const { mode, text } = added ? { mode: /^new file mode (\d+)$/m.exec(patch)?.[1], text: '' }
    : await originalText(repo, undo ? s.head : null, path)
  check(['100644', '100755'].includes(mode), unsupported)
  if (rollback) check(!undo && file.status === '.M' && s.head && confirmed === true, unsupported)
  const content = selectedText(text, patch, rows, undo || rollback)
  const latest = await repo.state({ includeRecent: false })
  check(latest.revision === s.revision && !latest.blocked, stale)
  selection(latest, files, { allowMixed: true })
  if (rollback) return rollbackPart(repo, latest, file, content, mode)
  if (added && undo && !content) {
    await repo.git(['update-index', '--force-remove', '--', path])
  } else {
    const hash = (await repo.git(['hash-object', '-w', '--stdin'], { input: content })).trim()
    await repo.git(['update-index', '-z', '--index-info'], { input: mode + ' ' + hash + '\t' + path + '\0' })
    if (forCommit) return { index: mode + ' ' + hash }
  }
  return { notice: undo ? '已取消暂存所选行' : '已暂存所选行' }
}
