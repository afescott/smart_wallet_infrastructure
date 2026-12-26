#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

usage() {
  cat <<'EOF'
Usage: ./start.sh [ui|api|all]

  ./start.sh       Start every component that is in this repo. For now that is the UI.
  ./start.sh ui    Start the wallet UI on http://127.0.0.1:5173
  ./start.sh api   Start the Axum API on http://127.0.0.1:3000
  ./start.sh all   Same as ./start.sh

The worker is not started by this script yet.
EOF
}

need_pnpm() {
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "pnpm is required. Install it, then run ./start.sh again." >&2
    exit 1
  fi
}

start_ui() {
  need_pnpm
  cd "$root/ui"
  if [[ ! -d node_modules ]]; then
    pnpm install
  fi
  echo "Wallet UI: http://127.0.0.1:5173"
  exec pnpm dev --host 127.0.0.1 --port 5173
}

start_api() {
  if ! command -v cargo >/dev/null 2>&1; then
    echo "cargo is required. Install Rust, then run ./start.sh api again." >&2
    exit 1
  fi
  echo "Wallet API: http://127.0.0.1:3000"
  cd "$root/apps/api"
  exec cargo run
}

component="${1:-all}"

case "$component" in
  -h|--help|help)
    usage
    ;;
  ui|all)
    start_ui
    ;;
  api)
    start_api
    ;;
  worker)
    echo "worker is not started by this script yet. Start the API with ./start.sh api" >&2
    exit 1
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac
