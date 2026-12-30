#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$root/ignored/playwright-browsers}"
cd "$root"
exec "$root/node_modules/.bin/playwright" "$@"
