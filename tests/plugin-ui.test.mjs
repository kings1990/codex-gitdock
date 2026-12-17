import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { JSDOM } from 'jsdom'
import { panelResource, resource } from '../plugins/git-dock/panel.mjs'
import { createUpdates } from '../plugins/git-dock/ui/updates.mjs'

test('Keep background notifications silent, escape release HTML and require an idle panel and confirmation to install', async t => {
  const { window } = new JSDOM((await panelResource(resource.uri)).text)
  const { document } = window
  Object.assign(globalThis, { document, window })
  t.after(() => { window.close(); delete globalThis.document; delete globalThis.window })
  const $ = id => document.getElementById(id)
  const dialog = $('updateDialog')
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false }
  let busy = true
  const calls = []
  const info = { repository: 'example/codex-gitdock', current: '1.0.0', latest: '1.2.0',
    available: true, notes: '<img src=x onerror=alert(1)> [bad](javascript:alert(1)) name@example.com', auto: true }
  const request = async (op, args) => {
    assert.equal(op, 'pluginUpdate')
    calls.push(args)
    if (args.action === 'install') return { ...info, installed: args.version }
    if (args.action === 'skip') info.skipped = true
    return info
  }
  createUpdates(request, () => busy)
  await tick()
  assert.ok(!dialog.open)
  assert.equal(document.querySelector('footer').lastElementChild, $('pluginUpdates'))
  assert.equal($('pluginUpdates').dataset.tip, 'GitDock 有新版本')
  assert.ok($('pluginUpdates').classList.contains('available'))
  $('pluginUpdates').click()
  assert.equal($('pluginNotes').textContent, info.notes)
  assert.equal($('pluginNotes').querySelector('img, a, script'), null)
  $('installPlugin').click()
  assert.equal(calls.length, 1)
  $('skipPlugin').click()
  await tick()
  assert.ok(!$('pluginUpdates').classList.contains('available'))
  busy = false
  $('checkPlugin').click()
  await tick()
  $('installPlugin').click()
  await tick()
  assert.deepEqual(calls.at(-1), { action: 'install', version: '1.2.0' })
  assert.ok($('installPlugin').hidden)
  assert.match($('pluginStatus').textContent, /v1\.2\.0.*新会话.*仍显示旧版.*重启 Codex/)
})
