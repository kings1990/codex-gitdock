import test from 'node:test'
import assert from 'node:assert/strict'
import { codeMirror as cm } from '../plugins/git-dock/ui/codemirror.mjs'
import { createEditorDiff } from '../plugins/git-dock/ui/editor-diff.mjs'
import { parsePatch } from '../plugins/git-dock/ui/view.mjs'

const doc = text => cm.Text.of(text.split('\n'))

function compare(original, saved, patch) {
  const a = doc(original)
  const config = createEditorDiff(doc(saved), parsePatch(patch).changes)
  return text => config.lineChunks(a, doc(text)).map(chunk => [
    chunk.fromA, chunk.fromB, original.slice(chunk.fromA, chunk.toA), text.slice(chunk.fromB, chunk.toB)
  ])
}

test('Keep repeated lines at the Git insertion point across distant edits, undo and view changes', () => {
  const original = 'A\nA\nB\nC\nD\n', saved = 'A\nA\nA\nB\nC\nD\n'
  const ranges = compare(original, saved, '@@ -1,2 +1,3 @@\n A\n+A\n A\n')
  const inserted = [2, 2, '', 'A\n']
  assert.deepEqual(ranges(saved), [inserted])
  assert.deepEqual(ranges(saved + 'extra'), [inserted, [10, 12, '', 'extra']])
  assert.deepEqual(ranges(saved), [inserted])
})

test('Compare characters only within changed lines and keep replacements separated by whitespace distinct', () => {
  const a = 'a\n\nb\nx\nlast', b = 'A\n\nB\nx\nlast'
  const ranges = compare(a, b, '@@ -1,5 +1,5 @@\n-a\n+A\n \n-b\n+B\n x\n last\n')
  assert.deepEqual(ranges(b), [[0, 0, 'a\n', 'A\n'], [3, 3, 'b\n', 'B\n']])
  assert.deepEqual(ranges('a\n\nB\nx\nlast'), [[3, 3, 'b\n', 'B\n']])
  assert.deepEqual(ranges(a), [])
  assert.deepEqual(ranges(a + '\n'), [[7, 7, 'last', 'last\n']])
})

test('Highlight only changed lines after adjacent indentation edits and restore Git hunks on undo', () => {
  const a = '  head\n  root\n  tail\n', b = '  head\n  \n  added\n  root\n  tail\n'
  const changes = parsePatch('@@ -1,3 +1,5 @@\n   head\n+  \n+  added\n   root\n   tail\n').changes
  const diffConfig = createEditorDiff(doc(b), changes)
  let state = cm.EditorState.create({ doc: b, extensions: [cm.unifiedMergeView({ original: a, diffConfig })] })
  const chunks = () => cm.getChunks(state).chunks
  const first = chunks()
  assert.deepEqual(first.map(c => [c.fromA, c.toA, c.fromB, c.toB]), [[7, 7, 7, 18]])
  state = state.update({ selection: { anchor: 8 } }).state
  assert.equal(chunks(), first)
  state = state.update({ changes: { from: 20, to: 24, insert: 'ROOT' } }).state
  assert.deepEqual(chunks().map(c => [c.removed, c.added]), [[1, 3]])
  state = state.update({ changes: { from: 20, to: 24, insert: 'root' } }).state
  assert.equal(chunks(), first)
  state = state.update({ changes: { from: 7, to: 18 } }).state
  assert.deepEqual(chunks(), [])
})

test('Avoid phantom lines at file boundaries, on deletion and in empty files or files without a final newline', () => {
  for (const [a, b, patch, expected] of [
    ['', '🍋', '@@ -0,0 +1 @@\n+🍋\n', [0, 0, '', '🍋']],
    ['x\n', '', '@@ -1 +0,0 @@\n-x\n', [0, 0, 'x\n', '']],
    ['x\n', 'x\n\n', '@@ -1 +1,2 @@\n x\n+\n', [2, 2, '', '\n']],
    ['x\ny', 'x\n', '@@ -1,2 +1 @@\n x\n-y\n', [2, 2, 'y', '']]
  ]) {
    const ranges = compare(a, b, patch)
    assert.deepEqual(ranges(b), [expected])
    assert.deepEqual(ranges(a), [])
  }
})
