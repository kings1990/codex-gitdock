import { createHash } from 'node:crypto'
import { remoteSource, selectedBranch } from './branch-ops.mjs'
import { check, descriptors, diffFlags, emptyTree, hashPattern, split0, stale, validPath } from './git-utils.mjs'

export function pushDefaults(active, remotes, branch, mode) {
  const fallback = remotes.find(r => r.name === 'origin') || (remotes.length === 1 && remotes[0])
  const pushRemote = active?.pushRemote || active?.remote || fallback?.name || ''
  const prefix = 'refs/remotes/' + pushRemote + '/'
  let pushTarget = ''
  if (active?.pushRef?.startsWith('refs/heads/')) pushTarget = active.pushRef.slice(11)
  else if (active?.push?.startsWith(prefix)) pushTarget = active.push.slice(prefix.length)
  else if (mode !== 'nothing' && (!active?.upstream || pushRemote !== active.remote ||
      active.merge === 'refs/heads/' + branch)) pushTarget = branch
  return { pushRemote, pushTarget }
}

export async function outgoingCount(repo, s, refs, { pushRemote, pushTarget }) {
  if (!s.head || !s.branch || !pushTarget) return null
  const destination = pushRemote + '/' + pushTarget
  if (s.upstream === destination) return s.ahead
  const base = refs.find(r => r.ref === 'refs/remotes/' + destination)?.oid
  if (base === s.head) return 0
  // A new branch inherits history already published on other branches.
  const range = base ? [base + '..' + s.head] : [s.head, '--not', '--remotes']
  return repo.git(['rev-list', '--count', ...range, '--']).then(Number, () => null)
}

export async function rangeLog(repo, { base, tip, offset = 0 }) {
  check(typeof tip === 'string' && hashPattern.test(tip) && typeof base === 'string' &&
    (!base || hashPattern.test(base)) && Number.isSafeInteger(offset) && offset >= 0, stale)
  const range = base ? base + '..' + tip : tip
  const log = await repo.git(['log', '--topo-order', '--format=%H%x00%an%x00%s', '-z', '--skip=' + offset,
    '-n', '100', range, '--'])
  const fields = split0(log)
  const commits = []
  for (let i = 0; i < fields.length; i += 3) {
    commits.push({ hash: fields[i], author: fields[i + 1], subject: fields[i + 2] })
  }
  return { commits }
}

async function comparison(repo, base, tip) {
  const range = base ? base + '..' + tip : tip
  const [{ commits }, count, raw] = await Promise.all([
    rangeLog(repo, { base, tip }),
    repo.git(['rev-list', '--count', range, '--']),
    repo.git(['diff', '--name-status', '--no-renames', '-z', base || await emptyTree(repo), tip, '--'])
  ])
  return { base, tip, commits, count: Number(count), files: descriptors(raw) }
}

export async function compare(repo, { from, to }) {
  const s = await repo.state({ includeRecent: false })
  function resolve(ref) {
    const oid = ref === 'HEAD' ? s.head : typeof ref === 'string' && hashPattern.test(ref)
      ? ref : s.refs.find(r => r.ref === ref)?.oid
    check(oid && hashPattern.test(oid), stale)
    return oid
  }
  return comparison(repo, resolve(from), resolve(to))
}

export async function rangeDiff(repo, { base, tip, path }) {
  check(typeof tip === 'string' && hashPattern.test(tip) && typeof base === 'string' &&
    (!base || hashPattern.test(base)) && validPath(path), stale)
  const patch = await repo.git(['diff', ...diffFlags, base || await emptyTree(repo), tip, '--', path])
  return { patch }
}

async function destination(repo, s, { remote, target }) {
  const entry = s.remotes.find(r => r.name === remote && !r.name.startsWith('-'))
  check(s.head && s.branch && entry && !s.blocked, '请选择有效远端')
  check(typeof target === 'string' && target && !target.startsWith('-') && !target.includes('\0'), '分支名无效')
  const ref = 'refs/heads/' + target
  await repo.git(['check-ref-format', ref])
  const url = await pushUrl(repo, remote)
  const raw = await repo.git(['ls-remote', '--refs', '--heads', '--', url, ref], { network: true })
  const base = raw.split('\n').find(line => line.endsWith('\t' + ref))?.split('\t')[0] || ''
  check(!base || hashPattern.test(base), stale)
  return { ref, base }
}

async function pushUrl(repo, remote) {
  const mirror = await repo.git(['config', '--bool', '--get', 'remote.' + remote + '.mirror'], { allow: [1] })
  check(mirror.trim() !== 'true', '不允许镜像推送')
  const url = (await repo.git(['remote', 'get-url', '--push', '--all', '--', remote])).replace(/\n$/, '')
  check(url && !url.includes('\n'), '存在多个推送地址，请在终端确认')
  return url
}

export async function deleteRemote(repo, s, data) {
  const branch = selectedBranch(s, data)
  check(data.confirmed === true && data.typed === branch.name, '请先确认操作。')
  const { remote, target, ref } = await remoteSource(repo, s, branch)
  const protectedBranch = '不能删除默认分支、受保护分支或无法确认默认分支的远端分支。'
  check(!branch.isDefault && !['main', 'master'].includes(target), protectedBranch)
  const url = await pushUrl(repo, remote)
  check((await repo.git(['remote', 'get-url', '--all', '--', remote])).replace(/\n$/, '') === url,
    '抓取与推送地址不同，不能删除远端分支。')
  const raw = await repo.git(['ls-remote', '--symref', '--', url, 'HEAD', ref], { network: true })
  const head = /^ref: (refs\/heads\/[^\t]+)\tHEAD$/m.exec(raw)?.[1]
  check(head && head !== ref, protectedBranch)
  check(raw.split('\n').includes(branch.oid + '\t' + ref), stale)
  const latest = await repo.state({ includeRecent: false })
  check(latest.revision === s.revision && !latest.blocked, stale)
  selectedBranch(latest, data)
  // The lease makes deletion conditional on the exact reviewed remote tip.
  await repo.git(['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no',
    '--force-with-lease=' + ref + ':' + branch.oid, remote, ':' + ref], { network: true })
  return { notice: '已删除远端分支' }
}

function pushSource(s, data) {
  const source = selectedBranch(s, data.ref === undefined ? { ref: 'refs/heads/' + s.branch, oid: s.head } : data)
  check(source.type === 'heads', stale)
  return source
}

function reviewId(s, source, { remote, target }, base) {
  return createHash('sha256').update(JSON.stringify([s.revision, source.ref, source.oid,
    source.upstream, remote, target, base])).digest('hex')
}

export async function pushPreview(repo, data) {
  const s = await repo.state({ includeRecent: false })
  check(s.revision === data.revision, stale)
  const source = pushSource(s, data)
  const { base } = await destination(repo, s, data)
  if (base) {
    const ancestor = await repo.git(['merge-base', base, source.oid], { allow: [1, 128] })
    check(ancestor.trim() === base, '目标包含本地没有的提交，请先抓取并整合，不能强推。')
  }
  return { ...await comparison(repo, base, source.oid), reviewId: reviewId(s, source, data, base) }
}

export async function push(repo, s, data) {
  check(data.confirmed === true, '请先检查推送目标和待推送提交。')
  const source = pushSource(s, data)
  check(data.reviewId === reviewId(s, source, data, data.base), stale)
  const { ref, base } = await destination(repo, s, data)
  check(base === data.base && base !== source.oid, stale)
  const latest = await repo.state({ includeRecent: false })
  check(latest.revision === s.revision && !latest.blocked &&
    pushSource(latest, data).upstream === source.upstream, stale)
  // A different Git client can move even a non-current ref after preview.
  // Push the reviewed object, then establish tracking only if the ref is intact.
  await repo.git(['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no',
    data.remote, source.oid + ':' + ref], { network: true })
  if (!source.upstream) {
    try {
      const refs = await repo.refs()
      const local = refs.find(r => r.ref === source.ref)
      const upstream = 'refs/remotes/' + data.remote + '/' + data.target
      check(local?.oid === source.oid && !local.upstream &&
        refs.some(r => r.ref === upstream && r.oid === source.oid), stale)
      await repo.git(['branch', '--set-upstream-to=' + upstream, source.name])
    } catch {
      return { notice: '推送已完成，但未能确认跟踪关系，请刷新核对。', warning: true }
    }
  }
  return { notice: '已推送至 ' + data.remote + '/' + data.target }
}
