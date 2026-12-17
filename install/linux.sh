#!/bin/sh
set -eu
CDPATH='' cd -P "$(dirname "$0")/.."
if [ ! -f package.json ]; then
  printf '%s\n' 'Extract the complete GitDock ZIP before running this installer.' >&2
  exit 1
fi
npm run install:codex
printf '\n%s\n' 'Installed. Open a new local Codex session and select Side panel > + > GitDock.'
printf '%s\n' 'If GitDock is missing or still shows the old version, restart Codex.'
