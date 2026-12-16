import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { writeClipboard } from '../plugins/git-dock/clipboard.mjs'

const text = "目录/文件 名 ('1').txt\nsrc/$(echo hello);$HOME.js"

function recorder(...results) {
  const calls = []
  function start(file, args, options) {
    const child = new EventEmitter()
    child.stdin = new PassThrough()
    child.stdin.on('finish', () => {
      calls.push({ file, args, options, input: child.stdin.read().toString() })
      const result = results.shift()
      if (result instanceof Error) child.emit('error', result)
      else child.emit('close', result)
    })
    return child
  }
  return { start, calls }
}

test('Send literal UTF-8 text to system clipboard tools over stdin, never in command arguments', async () => {
  for (const platform of ['darwin', 'win32']) {
    const { start, calls } = recorder(0)
    assert.equal(await writeClipboard(text, { platform, env: {}, start }), true)
    assert.equal(calls.length, 1)
    const [{ file, args, options, input }] = calls
    assert.equal(input, text)
    assert.ok(!args.join(' ').includes('文件'))
    assert.ok(!options.shell && options.timeout > 0)
    if (platform === 'darwin') {
      assert.equal(file, '/usr/bin/pbcopy')
      assert.equal(options.env.LC_ALL, 'en_US.UTF-8')
    } else {
      assert.match(file, /\\powershell\.exe$/i)
      assert.ok(args.includes('-NoProfile'))
      assert.match(args.at(-1), /Set-Clipboard/)
    }
  }
})

test('Use the Linux desktop clipboard and handle missing commands, failed writes and headless sessions', async () => {
  const env = { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }
  const { start, calls } = recorder(new Error('not installed'), 0, 1)
  assert.ok(await writeClipboard(text, { platform: 'linux', env, start }))
  assert.deepEqual(calls.map(c => c.file), ['wl-copy', 'xclip'])
  assert.ok(calls[1].args.includes('clipboard'))
  assert.ok(calls.every(c => c.input === text))
  assert.equal(await writeClipboard(text, { platform: 'linux', env: { DISPLAY: ':0' }, start }), false)
  assert.equal(await writeClipboard(text, { platform: 'linux', env: {}, start }), false)
  assert.equal(calls.length, 3)
})
