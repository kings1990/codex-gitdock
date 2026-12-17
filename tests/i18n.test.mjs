import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { locales, messages } from '../plugins/git-dock/ui/messages.mjs'
import { resolveLocale, translate, formatMessage } from '../plugins/git-dock/ui/i18n.mjs'

test('Resolve language preferences, regional variants, Chinese scripts and unknown locales', () => {
  for (const [tag, expected] of Object.entries({
    'zh-Hant': 'zh-CN', 'zh-HK': 'zh-CN', zh_TW: 'zh-CN', 'zh-Hans-TW': 'zh-CN',
    'zh-SG': 'zh-CN', 'en-AU': 'en', 'ja-JP': 'en', 'xx': 'en'
  })) assert.equal(resolveLocale([tag]), expected)
  assert.equal(resolveLocale([undefined, 'xx', 'ja-JP', 'zh']), 'zh-CN')
  assert.equal(resolveLocale(['constructor', 'toString']), 'en')
})

test('Cover all panel messages in each language and preserve arguments and user text', () => {
  const slots = s => (s.match(/\{\d+\}/g) || []).sort()
  assert.deepEqual(Object.keys(locales), ['zh-CN', 'en'])
  for (const [key, value] of Object.entries(messages)) {
    assert.ok(value.trim(), key)
    assert.doesNotMatch(value, /\p{Script=Han}/u, key)
    assert.deepEqual(slots(value), slots(key), key)
    assert.equal(translate('zh-CN', key), key)
  }
  const read = file => readFileSync(new URL('../plugins/git-dock/ui/' + file, import.meta.url), 'utf8')
  for (const file of ['index.html', 'view.mjs', 'app.mjs', 'branches.mjs', 'organizer.mjs', 'tools.mjs', 'push.mjs', 'extras.mjs', 'editor.mjs', 'bridge.mjs', 'updates.mjs', 'settings.mjs']) {
    for (const [, key] of read(file).matchAll(/(?:data-(?:i18n|hint|label|placeholder)="|')([^'"\n]*[\u4e00-\u9fff][^'"\n]*)['"]/g)) {
      assert.ok(Object.hasOwn(messages, key), file + ': ' + key)
    }
  }
  const name = '分支 {0} $& <test>'
  assert.equal(translate('en', '选择 {0}', name), 'Select ' + name)
  assert.equal(formatMessage('en', '已切换到 ' + name), 'Switched to ' + name)
  assert.equal(formatMessage('en', '已提交 2 个文件'), 'Files committed: 2')
  assert.match(formatMessage('en', '系统文件不参与提交'), /System files/)
  assert.equal(formatMessage('en', 'fatal: ' + name), 'fatal: ' + name)
})
