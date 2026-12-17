import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { absolutePath, bindChangeChecks, codeView, createDiffSearch, fileIcon, fileStatusCode, icon, layout, paired, parsePatch } from '../plugins/git-dock/ui/view.mjs'

test('Join Git paths to native worktree roots without changing literal backslashes on POSIX', () => {
  assert.equal(absolutePath('/', 'src/a\\b'), '/src/a\\b')
  assert.equal(absolutePath('C:\\', 'src/main.js'), 'C:\\src\\main.js')
  assert.equal(absolutePath('D:\\my repo', 'src/main.js'), 'D:\\my repo\\src\\main.js')
  assert.equal(absolutePath('\\\\host\\share\\repo', 'src/main.js'), '\\\\host\\share\\repo\\src\\main.js')
})

test('Resolve icons by filename before extension and use a document icon for unknown files', t => {
  const { window } = new JSDOM()
  globalThis.document = window.document
  t.after(() => { delete globalThis.document; window.close() })
  const glyph = path => {
    const node = fileIcon(path)
    assert.ok(node.matches('svg.icon[aria-hidden=true]'))
    assert.ok(node.querySelector('path[d]'))
    assert.equal(node.querySelector('[fill]:not([fill="none"]), [stroke="none"]'), null, path)
    assert.equal(node.textContent, '')
    return node.outerHTML
  }
  const java = glyph('src/main/java/BmsRiskManagementApiImpl.java')
  assert.equal(glyph('目录/a.b.JAVA'), java)
  assert.equal(glyph('orders/pom.xml'), glyph('pom.xml'))
  assert.equal(glyph('build.gradle.kts'), glyph('build.gradle'))
  assert.equal(glyph('.env.local'), glyph('.env'))
  assert.equal(glyph('module.d.ts'), glyph('app.ts'))
  assert.equal(glyph('app.yml'), glyph('app.yaml'))
  const names = ['pom.xml', 'mapper.xml', 'build.gradle', 'Main.kt', 'app.ts', 'app.js', 'index.vue',
    'app.yml', 'app.properties', 'package.json', 'app.json', 'init.sql', 'README.md', '.gitignore', 'Dockerfile',
    'App.tsx', 'index.html', 'style.css', 'yarn.lock', 'main.py', 'main.go', 'lib.c', 'lib.cpp', 'lib.cs',
    'lib.rs', 'app.rb', 'run.sh', 'notes.txt', 'logo.svg', 'table.csv', 'lib.jar']
  const fallback = icon('file').outerHTML
  assert.equal(new Set([fallback, java, ...names.map(glyph)]).size, names.length + 2)
  assert.equal(glyph('src.java/LICENSE'), glyph('notes.txt'))
  for (const path of ['src.java/unknown', 'java', 'a.unknown', 'a.constructor', 'a.java.bak']) {
    assert.equal(glyph(path), fallback, path)
  }
})

test('Share status badges between the working tree and history and distinguish untracked files from conflicts', () => {
  assert.equal(fileStatusCode('??'), 'U')
  for (const status of ['UU', 'AU', 'UA', 'UD', 'DU', 'AA', 'DD', 'U']) {
    assert.equal(fileStatusCode(status), '!', status)
  }
  for (const code of ['A', 'M', 'D', 'R']) {
    for (const status of [code, code + '.', '.' + code]) assert.equal(fileStatusCode(status), code, status)
  }
  assert.equal(fileStatusCode('AM'), 'M')
})

test('Preserve line numbers, whitespace and uneven replacements in unified and side-by-side diffs', () => {
  const patch = '--- a/src\n+++ b/src\n@@ -7,2 +8,3 @@\n-old\n+new\n+second\n same\n@@ -15 +17 @@\n-last\n'
  const { plus, minus, lines } = parsePatch(patch)
  assert.equal(plus, 2)
  assert.equal(minus, 2)
  const pairs = paired(lines)
  assert.equal(pairs[1][0].left, 7)
  assert.equal(pairs[1][1].right, 8)
  assert.equal(pairs[2][0], undefined)
  assert.equal(pairs[2][1].right, 9)
  assert.equal(pairs[3][0].left, 8)
  assert.equal(pairs[3][1].right, 10)
  assert.equal(pairs[5][0].left, 15)
  assert.equal(pairs[5][1], undefined)
})

test('Strip only Git markers and preserve leading operators, indentation and blank lines in both diff views', t => {
  const { window } = new JSDOM()
  globalThis.document = window.document
  t.after(() => { delete globalThis.document; window.close() })
  const { lines } = parsePatch('@@ -1,2 +1,4 @@\n---i\n+++i\n+  value += 1\n+\n \treturn i\n')
  for (const split of [false, true]) {
    const { content } = codeView(lines, split)
    const text = type => [...content.querySelectorAll('.' + type + ' .source')].map(node => node.textContent)
    assert.deepEqual(text('remove'), ['--i'])
    assert.deepEqual(text('add'), ['++i', '  value += 1', ''])
    assert.deepEqual(text('context'), split ? ['\treturn i', '\treturn i'] : ['\treturn i'])
  }
})

test('Show a character insertion once in unified view without changing Git selection or the split view', t => {
  const { window } = new JSDOM('<div id="bar"><span></span></div>')
  globalThis.document = window.document
  t.after(() => { delete globalThis.document; window.close() })
  const { lines, changes } = parsePatch('@@ -7 +8 @@\n-## License\n+## Licensea\n')
  const { content, sources } = codeView(lines, false)
  document.body.append(content)
  assert.equal(content.querySelectorAll('.line:not(.hunk)').length, 1)
  assert.equal(content.querySelector('.remove'), null)
  assert.deepEqual([...content.querySelectorAll('.line:not(.hunk) .num')].map(n => n.textContent), ['7', '8'])
  assert.equal(content.querySelector('.inline-change').textContent, 'a')
  assert.equal(sources.size, 1)
  assert.equal(sources.get(changes[0][1])[0].textContent, '## Licensea')
  let selected
  const selection = bindChangeChecks(content, sources, changes, document.getElementById('bar'), groups => { selected = groups })
  selection.update(null)
  selection.checks[0].click()
  assert.deepEqual(selected[0].map(line => line.row), [1, 2])
  const split = codeView(lines, true).content
  assert.equal(split.querySelector('.remove .source').textContent, '## License')
  assert.equal(split.querySelector('.add .inline-change').textContent, 'a')
})

test('Search by line without matching markers, numbers or duplicate context and retain the active match across views', t => {
  const { window } = new JSDOM()
  globalThis.document = window.document
  t.after(() => { delete globalThis.document; window.close() })
  const { lines } = parsePatch('@@ -92,3 +92,3 @@ foo\n-foo\n-foo\n+foo\n+foo_x foo中\n <img> Foo foo.bar\n')
  const search = createDiffSearch()
  function show(split) {
    const { content, sources } = codeView(lines, split)
    document.body.replaceChildren(search.button, search.bar, content)
    search.attach(sources)
  }
  show(true)
  search.button.click()
  const input = search.bar.querySelector('input')
  const count = search.bar.querySelector('output')
  function find(value) {
    input.value = value
    input.dispatchEvent(new window.Event('input'))
  }
  for (const query of ['92', '+foo', 'fo.']) {
    find(query)
    assert.equal(document.querySelector('mark'), null)
  }
  find('foo')
  assert.equal(count.textContent, '1/7')
  search.bar.querySelector('[aria-label="全词匹配"]').click()
  assert.equal(count.textContent, '1/5')
  assert.equal(document.querySelectorAll('.context mark').length, 4)
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  assert.equal(document.querySelector('.add mark.current').textContent, 'foo')
  show(false)
  assert.equal(document.querySelector('.add mark.current').textContent, 'foo')
  assert.equal(count.textContent, '3/5')
  assert.equal(document.activeElement, input)
  search.bar.querySelector('[aria-label^="下一处"]').click()
  assert.equal(document.querySelector('.context mark.current').textContent, 'Foo')
  search.bar.querySelector('[aria-label^="上一处"]').click()
  assert.equal(count.textContent, '3/5')
  find('foo.bar')
  assert.equal(count.textContent, '1/1')
  assert.equal(document.querySelector('.context .source').textContent, '<img> Foo foo.bar')
  assert.equal(document.querySelector('img'), null)
  search.bar.querySelector('[aria-label="正则表达式"]').click()
  find('^')
  assert.equal(document.querySelector('mark'), null)
})

test('Draw forks and merges from actual parents without duplicating common ancestors', () => {
  const { graph, width } = layout([
    { hash: 'merge', parents: ['a', 'b'] },
    { hash: 'b', parents: ['root'] },
    { hash: 'a', parents: ['root'] },
    { hash: 'root', parents: [] }
  ])
  assert.equal(width, 2)
  assert.deepEqual(graph[0].edges.map(e => e.to), [0, 1])
  assert.equal(graph[1].at, 1)
  assert.equal(graph[2].at, 0)
  assert.deepEqual(graph[2].edges.filter(e => !e.upper).map(e => e.to), [0, 0])
  assert.equal(graph[3].edges.length, 1)
})

test('Expose the GitDock session tab to Codex and keep interactive tools app-only', () => {
  const root = new URL('../', import.meta.url)
  const read = path => readFileSync(new URL(path, root), 'utf8')
  const { name: market, plugins: [plugin] } = JSON.parse(read('.agents/plugins/marketplace.json'))
  assert.equal(market, 'git-dock-local')
  assert.equal(plugin.name, 'git-dock')
  assert.equal(plugin.source.path, './plugins/git-dock')
  const dir = plugin.source.path + '/'
  const manifest = JSON.parse(read(dir + '.codex-plugin/plugin.json'))
  assert.equal(plugin.name, manifest.name)
  assert.equal(manifest.interface.displayName, 'GitDock')
  const skill = read(dir + manifest.skills + 'git-dock/SKILL.md')
  assert.match(skill, /^---\nname: git-dock\ndescription: .+\n---/)
  const server = JSON.parse(read(dir + manifest.mcpServers)).mcpServers['git-dock']
  assert.equal(server.cwd, undefined)
  assert.ok(server.args.some(arg => arg.includes('git-dock/' + manifest.version + '/mcp.mjs')))
  const input = ['initialize', 'tools/list', 'resources/list'].map((method, id) =>
    JSON.stringify({ jsonrpc: '2.0', id, method, params: { protocolVersion: '2025-06-18' } })).join('\n') + '\n'
  const lines = execFileSync(process.execPath, ['mcp.mjs'], {
    cwd: fileURLToPath(new URL(dir, root)), input, encoding: 'utf8', timeout: 5000
  }).trim().split('\n').map(line => JSON.parse(line))
  const { icons, ...serverInfo } = lines[0].result.serverInfo
  assert.deepEqual(serverInfo, {
    name: manifest.name, title: manifest.interface.displayName, version: manifest.version
  })
  assert.equal(icons?.[0].mimeType, 'image/svg+xml')
  assert.deepEqual(icons[0].sizes, ['any'])
  assert.equal(icons[0].src, 'data:image/svg+xml;base64,' + Buffer.from(read(dir + manifest.interface.logo)).toString('base64'))
  const [panel, api] = lines[1].result.tools
  assert.equal(panel.name, 'open_git_dock')
  assert.equal(panel.title, 'GitDock')
  assert.deepEqual(panel.icons, icons)
  assert.deepEqual(panel._meta['openai/ui'].entrypoints, [{ type: 'thread' }])
  assert.equal(api.name, 'git_dock_ui')
  assert.deepEqual(api._meta.ui.visibility, ['app'])
  assert.ok(api.inputSchema.required.includes('session'))
  assert.equal(api.inputSchema.properties.session.type, 'string')
  const [resource] = lines[2].result.resources
  assert.equal(resource.name, panel.title)
  assert.deepEqual(resource.icons, icons)
  assert.equal(resource.uri, 'ui://git-dock/panel-' + manifest.version + '.html')
  assert.equal(manifest.version, JSON.parse(read('package.json')).version)
  assert.equal(manifest.version, JSON.parse(read('plugins/marketplace.json')).plugins[0].version)
  assert.equal(manifest.version, JSON.parse(read('package-lock.json')).packages[''].version)
  assert.ok(read(dir + 'ui/bridge.mjs').includes("version: '" + manifest.version + "'"))
  assert.equal(resource.uri, panel._meta.ui.resourceUri)
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
})
