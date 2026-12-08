#!/usr/bin/env bash
# Build the program. Run inside WSL/Linux: bash scripts/wsl.sh bash scripts/build.sh
# SBPF v0 is loadable on every cluster and by LiteSVM.
set -euo pipefail
cargo-build-sbf --arch v0 --manifest-path programs/floor/Cargo.toml
