#!/usr/bin/env bash
# Run a command inside WSL with the Solana toolchain on PATH.
# Usage (from Windows): wsl -e bash scripts/wsl.sh <command...>
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
export CARGO_TARGET_DIR="$HOME/floor-target"
cd "$(dirname "$0")/.." || exit 1
exec "$@"
