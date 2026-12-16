#!/usr/bin/env node
import { installFromGitHub } from '../plugins/git-dock/updates.mjs'

try {
  const { current, installed } = await installFromGitHub({ repository: 'kings1990/codex-gitdock' })
  if (current === installed) {
    console.log('GitDock ' + installed + ' is up to date.')
  } else {
    console.log(current ? 'Updated GitDock ' + current + ' -> ' + installed : 'Installed GitDock ' + installed)
    console.log('Open a new local Codex session and select Side panel > + > GitDock.')
  }
} catch (err) {
  console.error('GitDock: ' + err.message)
  process.exitCode = 1
}
