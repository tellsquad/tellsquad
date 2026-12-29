#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(parseInt(process.versions.node) > 22 || /^22\.(1[89]|[2-9][0-9])\./.test(process.versions.node) ? 0 : 1)' || ! command -v codex >/dev/null 2>&1; then
  echo "Install Node.js 22.18+ and Codex CLI, sign in with codex login, then open this installer again."
  exit 1
fi
umask 077
target="$HOME/Tellsquad Codex Bridge"
if [ -e "$target" ] || [ -L "$target" ]; then
  echo "Move the existing $target aside before installing a new copy."
  exit 1
fi
mkdir "$target"
cp bridge.mjs Start.command README.md "$target/"
chmod 700 "$target/Start.command"
echo "Installed. Next time, open $target/Start.command"
exec "$target/Start.command"
