#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec /bin/sh "${0:A:h}/linux.sh"
