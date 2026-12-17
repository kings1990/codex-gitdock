import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validPath } from '../plugins/git-dock/git-utils.mjs'

const windows = process.platform === 'win32'
const installer = name => new URL('../install/' + name, import.meta.url)

test('Ship platform launchers with compatible interpreters and line endings', () => {
  for (const file of ['macos.command', 'linux.sh']) {
    const script = readFileSync(installer(file), 'utf8')
    assert.match(script, /^#!\/bin\/(?:z)?sh\n/)
    assert.ok(!script.includes('\r'))
  }
  const cmd = readFileSync(installer('windows.cmd'), 'utf8')
  assert.match(cmd, /pushd "%~dp0\.\."/i)
  assert.match(cmd, /call npm(?:\.cmd)? run install:codex/i)
})

test('Exit with installation guidance when npx cannot find the Codex CLI', t => {
  const home = mkdtempSync(join(tmpdir(), 'GitDock no CLI '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const child = spawnSync(process.execPath, [fileURLToPath(installer('gitdock.mjs'))], {
    cwd: home, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, CODEX_HOME: home, PATH: home }
  })
  assert.ifError(child.error)
  assert.equal(child.status, 1)
  assert.match(child.stderr, /Codex CLI/)
  assert.equal(child.stdout, '')
})

test('Handle installer paths with spaces from another directory and propagate registration and installation failures', t => {
  const dir = mkdtempSync(join(tmpdir(), 'GitDock test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'GitDock package')
  const bin = join(root, 'node_modules', '.bin')
  const installDir = join(root, 'install')
  mkdirSync(bin, { recursive: true })
  mkdirSync(installDir)
  copyFileSync(new URL('../package.json', import.meta.url), join(root, 'package.json'))
  for (const file of ['macos.command', 'linux.sh', 'windows.cmd']) {
    copyFileSync(installer(file), join(installDir, file))
  }
  const stub = windows
    ? '@echo off\r\necho %*>>calls\r\nif "%2"=="%FAIL_STEP%" exit /b 1\r\nexit /b 0\r\n'
    : '#!/bin/sh\nprintf "%s\\n" "$*" >> calls\n[ "$2" != "$FAIL_STEP" ]\n'
  writeFileSync(join(bin, windows ? 'codex.cmd' : 'codex'), stub, { mode: 0o755 })
  const commands = windows ? [['cmd.exe', '/d', '/c', 'windows.cmd']] : [['sh', join(installDir, 'linux.sh')]]
  if (process.platform === 'darwin') commands.push(['zsh', join(installDir, 'macos.command')])
  const calls = join(root, 'calls')
  for (const [shell, ...args] of commands) {
    for (const step of ['marketplace', 'add', '']) {
      writeFileSync(calls, '')
      const child = spawnSync(shell, args, {
        cwd: dir, encoding: 'utf8', timeout: 15000,
        env: { ...process.env, CI: '1', CODEX_HOME: dir, FAIL_STEP: step, PATH: installDir + (windows ? ';' : ':') + process.env.PATH }
      })
      assert.ifError(child.error)
      assert.equal(child.status !== 0, !!step, child.stderr || child.stdout)
      if (step) {
        assert.doesNotMatch(child.stdout, /restart Codex/)
      } else {
        assert.match(child.stdout, /Installed\. Open a new local Codex session and select Side panel > \+ > GitDock\./)
        assert.match(child.stdout, /missing.*restart Codex/)
      }
      const expected = ['plugin marketplace add .']
      if (step !== 'marketplace') expected.push('plugin add git-dock@git-dock-local')
      assert.deepEqual(readFileSync(calls, 'utf8').trim().split(/\r?\n/), expected)
    }
  }
})

test('Keep Git paths slash-separated and reject Windows traversal and drive-relative paths', () => {
  assert.ok(validPath('src/中文 file.txt'))
  for (const file of ['..\\outside', 'dir\\.git\\config', 'C:relative', 'file:stream']) {
    assert.equal(validPath(file), !windows)
  }
})
