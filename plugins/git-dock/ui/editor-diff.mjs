import { codeMirror } from './codemirror.mjs'

// Zero-based line boundaries. Git only numbers the side that exists for an insertion or deletion.
function gitRanges(changes) {
  let delta = 0
  return changes.map(group => {
    const removed = group.filter(line => line.type === 'remove').length
    const added = group.length - removed
    const left = (group[0].left ?? group[0].right - delta) - 1
    const right = left + delta
    delta += added - removed
    return { left, right, removed, added }
  })
}

function draftRanges(base, saved, draft, git) {
  let start = 0, end = saved.length
  const shift = draft.length - saved.length
  while (start < end && saved[start] === draft[start]) start++
  while (end > start && end + shift > start && saved[end - 1] === draft[end + shift - 1]) end--

  // Keep Git's choice of anchors in repeated text outside the edited region.
  const before = [], after = []
  let prefixDelta = 0, suffixDelta = 0
  for (const range of git) {
    if (range.right + range.added < start) {
      before.push(range)
      prefixDelta += range.removed - range.added
    } else if (range.right > end) {
      after.push({ ...range, right: range.right + shift })
      suffixDelta += range.removed - range.added
    } else {
      start = Math.min(start, range.right)
      end = Math.max(end, range.right + range.added)
    }
  }

  let left = start + prefixDelta, right = start
  const a = base.slice(left, base.length - (saved.length - end) - suffixDelta)
  const b = draft.slice(start, end + shift)
  const parts = codeMirror.diffArrays(a, b, { timeout: 30 })
  if (!parts) return [...before, { left, right, removed: a.length, added: b.length, precise: false }, ...after]

  const middle = []
  let group
  for (const part of parts) {
    if (part.added || part.removed) {
      if (!group) {
        group = { left, right, removed: 0, added: 0 }
        middle.push(group)
      }
      if (part.added) group.added += part.count
      else group.removed += part.count
    } else group = null
    if (!part.added) left += part.count
    if (!part.removed) right += part.count
  }
  return [...before, ...middle, ...after]
}

function lineChunk(a, b, range) {
  const { left, right, removed, added, precise } = range
  const fromA = a.line(left + 1).from, fromB = b.line(right + 1).from
  const toA = removed ? a.line(left + removed).to + 1 : fromA
  const toB = added ? b.line(right + added).to + 1 : fromB
  let edits = [], skipped = false
  // Character alignment may emphasize text within a pair, never move the block boundary.
  for (let i = 1; i <= Math.min(removed, added, 200); i++) {
    const old = a.line(left + i), next = b.line(right + i)
    if (old.length + next.length > 4096) {
      skipped = true
      continue
    }
    const x = old.from - fromA, y = next.from - fromB
    for (const change of codeMirror.diff(old.text, next.text, { scanLimit: 100 })) {
      edits.push(new codeMirror.Change(x + change.fromA, x + change.toA, y + change.fromB, y + change.toB))
    }
  }
  // @codemirror/merge counts an empty side as one line. Without explicit edits it can hide
  // a whole deletion, a skipped long line or a change to the final newline.
  let inline = false
  if (removed < 10 && removed === Math.max(added, 1)) {
    const length = toA - fromA - 1
    if (skipped || !edits.length) {
      edits = [new codeMirror.Change(0, length, 0, added ? toB - fromB - 1 : 0)]
    } else {
      // Match the merge view's unchanged-text threshold for the original-number gutter.
      const deleted = edits.reduce((n, change) => n + change.toA - change.fromA, 0)
      inline = length - deleted > 2 * removed
    }
  }
  return Object.assign(new codeMirror.Chunk(edits, fromA, toA, fromB, toB, precise), range, { inline })
}

export function createEditorDiff(saved, changes) {
  const git = gitRanges(changes)
  // Keep terminators: a final newline changes the last Git line, not an extra empty line.
  const lines = doc => doc.toString().match(/[^\n]*\n|[^\n]+$/g) || []
  let originalLines, savedLines, clean, lastDoc, lastChunks
  return {
    lineChunks(a, b) {
      if (b === lastDoc) return lastChunks
      if (b.eq(saved)) {
        clean ??= git.map(range => lineChunk(a, b, range))
        lastChunks = clean
      } else {
        originalLines ??= lines(a)
        savedLines ??= lines(saved)
        const ranges = draftRanges(originalLines, savedLines, lines(b), git)
        lastChunks = ranges.map(range => lineChunk(a, b, range))
      }
      lastDoc = b
      return lastChunks
    },
    isSaved: chunks => chunks === clean
  }
}
