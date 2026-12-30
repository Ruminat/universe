#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -n "${UNIVERSE_PREVIEW_DIR:-}" ]]; then
  scratch="$UNIVERSE_PREVIEW_DIR"
else
  scratch="$(mktemp -d /tmp/universe-playwright.XXXXXX)"
  trap 'rm -f "$scratch/universe.sqlite" "$scratch/universe.sqlite-wal" "$scratch/universe.sqlite-shm"; rm -rf "$scratch/input"; rmdir "$scratch"' EXIT
fi

export GOCACHE="${GOCACHE:-$root/ignored/go-build}"
export UNIVERSE_AUTH_EMAIL="${PUBLIC_UNIVERSE_LOCAL_ADMIN_EMAIL:-browser@example.invalid}"
export UNIVERSE_ADMIN_EMAILS="$UNIVERSE_AUTH_EMAIL"
export UNIVERSE_AUTH_ORIGIN="${UNIVERSE_PREVIEW_API_ORIGIN:-https://localhost:14321}"
export UNIVERSE_AUTH_KEY="${UNIVERSE_PREVIEW_AUTH_KEY:-synthetic-browser-fixture-auth-key-0000}"
export RESEND_API_KEY=unused-browser-fixture
export UNIVERSE_AUTH_FROM=browser@example.invalid
export UNIVERSE_AUTH_INVITES=1

node "$root/tests/browser/fixture.mjs" "$scratch/input" "$UNIVERSE_AUTH_KEY"
if [[ -z "${UNIVERSE_PREVIEW_DIR:-}" ]]; then
  artifacts="$root/ignored/playwright-api"
  mkdir -p "$artifacts"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
    -addext 'subjectAltName=DNS:localhost' -keyout "$artifacts/dev.key" -out "$artifacts/dev.crt" 2>/dev/null
fi
cd "$root/apps/api"
go run ./cmd/import-universe -mode apply -input "$scratch/input" -sqlite "$scratch/universe.sqlite" >/dev/null
node --input-type=module - "$scratch/universe.sqlite" "$UNIVERSE_AUTH_KEY" <<'NODE'
import { createHmac, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const [, , file, key] = process.argv
const db = new DatabaseSync(file)
try {
  const id = '9579550408db4fec8ee22cad11c35d5a'
  db.prepare('INSERT INTO users(id, email) VALUES (?, ?)').run(id, 'second@example.invalid')
  const owner = db.prepare('SELECT id FROM users WHERE legacy_owner=1').get().id
  db.prepare('INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(createHmac('sha256', key).update('universe-browser-second-device').digest(), owner, Math.floor(Date.now()/1000)+86400)
  const hash = createHmac('sha256', key).update('universe-browser-other-session').digest()
  db.prepare('INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hash, id, Math.floor(Date.now() / 1000) + 86_400)
  if (process.env.UNIVERSE_PREVIEW_DIR) {
    const grant = db.prepare(`INSERT INTO api_agents
      (id, user_id, audience, token_hash, scopes, expires_at, grant_key, grant_fingerprint)
      VALUES (?, ?, 'mcp', ?, '[]', ?, ?, ?)`)
    for (const [scope, days] of [['sort:documents', 7], ['manage:universe', 30]]) {
      const id = randomBytes(16).toString('hex')
      grant.run(id, owner, randomBytes(32), Math.floor(Date.now() / 1000) + days * 86_400, id, scope)
      if (scope === 'manage:universe')
        db.prepare('INSERT INTO oauth_agent_refresh(agent_id, current_hash) VALUES (?, ?)').run(id, randomBytes(32))
    }
  }
} finally {
  db.close()
}
NODE
if [[ -n "${UNIVERSE_PREVIEW_DIR:-}" ]]; then
  node "$root/scripts/preview-flashcards.mjs" "$scratch/universe.sqlite"
fi
export UNIVERSE_CARDS_KEY_FILE="$scratch/input/server/vault.key"
args=(-addr "127.0.0.1:${UNIVERSE_PREVIEW_API_PORT:-18090}" -sqlite "$scratch/universe.sqlite")
if [[ -n "${UNIVERSE_PREVIEW_DIR:-}" ]]; then
  go build -o "$scratch/universe-api" .
  exec "$scratch/universe-api" "${args[@]}"
fi
go run . "${args[@]}"
