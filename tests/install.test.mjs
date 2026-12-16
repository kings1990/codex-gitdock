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

test('通用安装包包含三端入口，脚本换行与解释器兼容', () => {
  for (const file of ['macos.command', 'linux.sh']) {
    const script = readFileSync(installer(file), 'utf8')
    assert.match(script, /^#!\/bin\/(?:z)?sh\n/)
    assert.ok(!script.includes('\r'))
  }
  const cmd = readFileSync(installer('windows.cmd'), 'utf8')
  assert.match(cmd, /pushd "%~dp0\.\."/i)
  assert.match(cmd, /call npm(?:\.cmd)? run install:codex/i)
})

test('npx 入口缺少 Codex CLI 时提示安装依赖并返回非零', t => {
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

test('从其他目录启动安装器，路径含空格；注册失败时不安装，安装失败时返回非零', t => {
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
      if (!step) assert.match(child.stdout, /Installed\. Open a new local Codex session and select Side panel > \+ > GitDock\./)
      const expected = ['plugin marketplace add .']
      if (step !== 'marketplace') expected.push('plugin add git-dock@git-dock-local')
      assert.deepEqual(readFileSync(calls, 'utf8').trim().split(/\r?\n/), expected)
    }
  }
})

test('Git 文件路径保留正斜杠；Windows 拒绝反斜杠穿越和驱动器相对路径', () => {
  assert.ok(validPath('src/中文 file.txt'))
  for (const file of ['..\\outside', 'dir\\.git\\config', 'C:relative', 'file:stream']) {
    assert.equal(validPath(file), !windows)
  }
})
