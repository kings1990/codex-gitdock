import { AsyncLocalStorage } from 'node:async_hooks'
import { check } from './git-utils.mjs'

const context = new AsyncLocalStorage()
const cancelled = '已取消，请核对已抓取的引用。'
const cancellable = new Set(['fetch', 'pushPreview', 'push', 'update', 'updateBranch', 'checkoutUpdate',
  'pullRebase', 'pullMerge', 'rebase', 'checkoutRebase', 'switch', 'merge', 'deleteRemote'])
const safe = new Set(['status', 'rev-parse', 'for-each-ref', 'config', 'remote', 'reflog', 'log', 'diff',
  'ls-files', 'ls-tree', 'check-ref-format', 'merge-base', 'rev-list', 'check-attr', 'show', 'cat-file',
  'ls-remote', 'fetch', 'diff-tree', 'check-ignore'])

export function runJob(repo, op, id, run) {
  if (id === undefined) return run()
  check(typeof id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(id) && !repo.jobs.has(id), '无效任务')
  const task = { id, op, started: Date.now(), commands: [], cancellable: cancellable.has(op) }
  repo.jobs.set(id, task)
  return context.run(task, async () => {
    try {
      const result = await run()
      check(!task.cancelled, cancelled)
      return result
    } finally {
      task.ended = Date.now()
      task.cancellable = false
      delete task.child
      const finished = [...repo.jobs.values()].filter(j => j.ended)
      for (const old of finished.slice(0, -40)) repo.jobs.delete(old.id)
    }
  })
}

export function jobInfo(repo, id, cancel) {
  const job = repo.jobs.get(id)
  if (!job) return { cancelled: false }
  if (cancel && job.cancellable && !job.cancelled) {
    job.cancelled = true
    job.child?.kill()
  }
  const { commands, started, ended, cancellable, cancelled } = job
  return { commands, started, ended, cancellable: cancellable && !cancelled, cancelled: !!cancelled }
}

// Keep command names, never arguments, credentials, paths or hook output. Once
// a local mutation starts, do not interrupt the operation or its recovery.
export function trackCommand(args) {
  const job = context.getStore()
  if (!job) return
  check(!job.cancelled, cancelled)
  let i = 0
  while (args[i] === '-c' || args[i] === '--no-replace-objects') i += args[i] === '-c' ? 2 : 1
  const verb = args[i]
  if (!safe.has(verb) && !(verb === 'worktree' && args[i + 1] === 'list')) job.cancellable = false
  const event = { verb, start: Date.now() }
  job.commands.push(event)
  if (job.commands.length > 100) job.commands.shift()
  return {
    start(child) {
      if (job.cancellable && ['fetch', 'ls-remote'].includes(verb)) job.child = child
    },
    end(code) {
      event.ms = Date.now() - event.start
      event.code = code
      if (['fetch', 'ls-remote'].includes(verb)) delete job.child
      return job.cancelled ? new Error(cancelled) : null
    }
  }
}
