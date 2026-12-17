import { readFile } from 'node:fs/promises'

export const { version } = JSON.parse(await readFile(new URL('./.codex-plugin/plugin.json', import.meta.url), 'utf8'))
const mark = 'data:image/svg+xml;base64,' + await readFile(new URL('./ui/mark.svg', import.meta.url), 'base64')
export const icons = [{ src: mark, mimeType: 'image/svg+xml', sizes: ['any'] }]
const uri = 'ui://git-dock/panel-' + version + '.html'
// Open desktop windows may keep a previous tool descriptor after a plugin update.
const previous = JSON.parse(await readFile(new URL('./panel-versions.json', import.meta.url), 'utf8'))
const panelUris = new Set([uri, ...previous.map(v => 'ui://git-dock/panel-' + v + '.html'), ...['1.2.0', '1.2.1', '1.2.2', '1.2.3', '1.3.0', '1.3.1', '1.4.0', '1.4.1', '1.4.2', '1.5.0', '1.6.0', '1.6.1', '1.8.0', '1.8.1'].map(v => 'ui://git-desk/panel-' + v + '.html')])
export const resource = { uri, name: 'GitDock', mimeType: 'text/html;profile=mcp-app', icons }

export const tools = [
  {
    name: 'open_git_dock',
    title: 'GitDock',
    icons,
    description: 'Show the interactive GitDock panel for this local Codex thread. Takes no path and does not change Git state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'GitDock', readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: uri, visibility: ['app', 'model'] },
      'openai/ui': { entrypoints: [{ type: 'thread' }] }
    }
  },
  {
    name: 'git_dock_ui',
    description: 'Private GitDock panel interaction. Only for the authenticated UI, never call from chat.',
    inputSchema: {
      type: 'object', required: ['session', 'op', 'data'], additionalProperties: false,
      properties: {
        session: { type: 'string', pattern: '^[a-f0-9]{64}$' },
        op: { type: 'string' }, data: { type: 'object', additionalProperties: true }
      }
    },
    _meta: { ui: { visibility: ['app'] } }
  }
]

async function buildPanel() {
  const read = name => readFile(new URL('./ui/' + name, import.meta.url), 'utf8')
  const [page, css, preferences, messages, i18n, view, bridge, updates, settings, organizer, branches, extras, pushView, workbench, codemirror, editorDiff, editor, app] = await Promise.all(
    ['index.html', 'style.css', 'preferences.mjs', 'messages.mjs', 'i18n.mjs', 'view.mjs', 'bridge.mjs', 'updates.mjs', 'settings.mjs', 'organizer.mjs', 'branches.mjs', 'extras.mjs', 'push.mjs', 'tools.mjs', 'codemirror.mjs', 'editor-diff.mjs', 'editor.mjs', 'app.mjs'].map(read)
  )
  // MCP Apps load a single sandbox document, without a base URL for sibling files.
  const script = [preferences, messages, i18n, view, bridge, updates, settings, organizer, branches, extras, pushView, workbench, codemirror, editorDiff, editor, app].join('\n')
    .replace(/^export (function|const) /gm, '$1 ')
    .replace(/^import .* from '\.\/(preferences|messages|i18n|view|bridge|updates|settings|organizer|branches|extras|push|tools|codemirror|editor-diff|editor)\.mjs'$/gm, '')
  return page.replaceAll('/mark.svg', mark)
    .replace('<link rel="stylesheet" href="/style.css">', () => '<style>' + css + '</style>')
    .replace('</body>', () => '<script>(() => {\n"use strict";\n' + script + '\n})()</script></body>')
}

// The running session can outlive its on-disk cache during a Codex upgrade.
let html
export async function panelResource(requestedUri) {
  if (!panelUris.has(requestedUri)) throw new Error('未找到面板资源')
  html ??= await buildPanel()
  return { uri: requestedUri, name: resource.name, mimeType: resource.mimeType, text: html, _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } } }
}
