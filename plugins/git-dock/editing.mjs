import { createHash, randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { constants } from 'node:fs'
import { access, lstat, open, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { selection } from './changes.mjs'
import { check, hashPattern, stale, validPath } from './git-utils.mjs'
import { workingDiff } from './partial.mjs'

const limit = 512 * 1024
const unsupported = '仅可编辑不超过 512 KiB、换行一致且完整预览的普通 UTF-8 文本文件。'

function decode(bytes) {
  check(bytes.length <= limit && isUtf8(bytes) && !bytes.includes(0), unsupported)
  const raw = bytes.toString()
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const bom = raw.startsWith('\ufeff') ? '\ufeff' : ''
  const body = raw.slice(bom.length)
  const text = body.replaceAll('\r\n', '\n')
  check(!text.includes('\r') && (eol === '\n' || text.replaceAll('\n', eol) === body), unsupported)
  return { text, eol, bom }
}

async function originalText(repo, s, file, layer) {
  const index = layer === 'work'
  if (['??', '.A'].includes(file.status) || (!index && file.status.startsWith('A'))) return ''
  const oid = index ? file.index.split(' ')[1]
    : (await repo.git(['ls-tree', '-z', s.head, '--', file.path])).split('\t')[0].split(' ')[2]
  check(hashPattern.test(oid) && Number(await repo.git(['cat-file', '-s', oid])) <= limit, unsupported)
  return decode(await repo.git(['cat-file', 'blob', oid], { binary: true })).text
}

const identity = stat => [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')

async function snapshot(repo, s, { revision, files, layer }) {
  check(!s.blocked && revision === s.revision, stale)
  const [file] = selection(s, files, { allowMixed: true })
  check(files.length === 1 && validPath(file.path) && file.regular && !file.system &&
    ['.M', '.A', 'M.', 'A.', 'MM', 'AM', '??'].includes(file.status) && ['all', 'work'].includes(layer), unsupported)
  const local = join(await realpath(repo.root), file.path)
  check(!relative(local, await realpath(local)), unsupported)
  const info = await lstat(local, { bigint: true })
  check(info.isFile() && info.nlink === 1n && info.size <= limit && (info.mode & 0o222n), unsupported)
  await access(local, constants.W_OK)
  const handle = await open(local, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    check(identity(await handle.stat({ bigint: true })) === identity(info), stale)
    const bytes = await handle.readFile()
    check(identity(await handle.stat({ bigint: true })) === identity(info), stale)
    const token = createHash('sha256').update(JSON.stringify([revision, file.stamp, layer])).update(bytes).digest('hex')
    return { file, local, info, token, ...decode(bytes) }
  } finally {
    await handle.close()
  }
}

export async function editFile(repo, s, data) {
  const { file, text, token } = await snapshot(repo, s, data)
  const { editable, patchId } = await workingDiff(repo, file.path, data.layer)
  check(data.patchId === undefined || data.patchId === patchId, stale)
  check(editable, unsupported)
  return { text, token, original: await originalText(repo, s, file, data.layer) }
}

export async function saveFile(repo, s, data) {
  const { text } = data
  check(data.confirmed === true && typeof text === 'string' && !/[\0\r\p{Cs}]/u.test(text), unsupported)
  const { local, info, token, bom, eol } = await snapshot(repo, s, data)
  check(data.token === token, stale)
  const content = bom + text.replaceAll('\n', eol)
  check(Buffer.byteLength(content) <= limit, unsupported)

  // Write beside the target so a failed save never leaves a partially written file.
  const temp = join(dirname(local), '.git-dock-' + randomUUID() + '.tmp')
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(content)
      await handle.chmod(Number(info.mode & 0o777n))
    } finally {
      await handle.close()
    }
    check(!relative(local, await realpath(local)) && identity(await lstat(local, { bigint: true })) === identity(info), stale)
    await rename(temp, local)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
  return { notice: '已保存工作区文件，暂存区未更改。' }
}
