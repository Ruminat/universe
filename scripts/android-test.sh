#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/android-env.sh"
cd "$UNIVERSE_ROOT"
bash scripts/android.sh emulator
bash scripts/android.sh prepare-screen
node --input-type=module <<'JS'
import net from 'node:net'
const server = net.createServer()
server.once('error', () => { console.error('Порт 18091 занят. Остановите предыдущий тестовый API.'); process.exitCode = 1 })
server.listen(18091, '127.0.0.1', () => server.close())
JS
review_dir="$UNIVERSE_ROOT/ignored/android-test-api"
mkdir -p "$review_dir" "$UNIVERSE_ROOT/ignored/screenshots/android"
scratch="$(mktemp -d /tmp/universe-android.XXXXXX)"
review_pid=""
trap 'if [[ -n "$review_pid" ]]; then kill "$review_pid" 2>/dev/null || true; wait "$review_pid" 2>/dev/null || true; fi; rm -rf "$scratch"' EXIT
export UNIVERSE_AUTH_EMAIL=android@example.invalid
export UNIVERSE_ADMIN_EMAILS=android@example.invalid
export UNIVERSE_AUTH_INVITES=1
export UNIVERSE_AUTH_ORIGIN=https://localhost
export UNIVERSE_AUTH_KEY=synthetic-android-fixture-auth-key-0000
export RESEND_API_KEY=unused-android-fixture
export UNIVERSE_AUTH_FROM=android@example.invalid
export GOCACHE="${GOCACHE:-$UNIVERSE_ROOT/ignored/go-build}"
node tests/browser/fixture.mjs "$scratch/input" "$UNIVERSE_AUTH_KEY"
(
  cd apps/api
  go run ./cmd/import-universe -mode apply -input "$scratch/input" -sqlite "$scratch/universe.sqlite" >/dev/null
  go build -o "$review_dir/server" .
)
"$review_dir/server" -addr 127.0.0.1:18091 -sqlite "$scratch/universe.sqlite" -vault-key "$scratch/input/server/vault.key" >"$review_dir/server.log" 2>&1 &
review_pid=$!
for ((attempt=0; attempt<30; attempt++)); do
  if curl -fsS http://127.0.0.1:18091/api/health >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:18091/api/health >/dev/null
bash scripts/android.sh gradle :app:connectedVisualAndroidTest "$@"
for screen in general general-menu medicine medicine-menu travel travel-menu catalog catalog-menu random random-menu billing documents labs-search allergy random-expanded; do
  adb -s emulator-5556 pull "/sdcard/Download/universe-screenshots/$screen.png" "$UNIVERSE_ROOT/ignored/screenshots/android/$screen.png"
done
