#!/usr/bin/env bash
# Usage: e2e.sh [e2e|demo]
# Run the end-to-end test (or the demo chain) inside Linux/WSL from a copy of the TypeScript sources,
# so it gets Linux node_modules and talks to the validator over loopback.
set -euo pipefail
src="$PWD"
mode="${1:-e2e}"
work="$HOME/floor-$mode"
export PATH="$(ls -d "$HOME"/.nvm/versions/node/v2[2-9]*/bin 2>/dev/null | tail -1):$PATH"
export NVM_DIR="$HOME/.nvm"
mkdir -p "$work"
rm -rf "$work/sdk" "$work/cli" "$work/keeper" "$work/backtest" "$work/indexer" "$work/scripts" "$work/data"
cp -r "$src/sdk" "$src/cli" "$src/keeper" "$src/indexer" "$src/backtest" "$src/scripts" "$src/tsconfig.json" "$work/"
node -e '
  const fs = require("fs");
  const p = JSON.parse(fs.readFileSync(process.argv[1]));
  delete p.workspaces;
  fs.writeFileSync(process.argv[2], JSON.stringify(p));
' "$src/package.json" "$work/package.json"
cd "$work"
npm install --no-fund --no-audit --loglevel=error >/dev/null
PROJECT_DIR="$src" exec node --import tsx "scripts/$mode.ts"
