#!/usr/bin/env bash
set -euo pipefail
umask 077

site="${STAGING_SITE:-https://universe-staging.shrek-labs.ru}"
origin="${STAGING_ORIGIN:-https://universe-vps-staging.shrek-labs.ru}"
browser_agent='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

request() {
  local expected="$1" path="$2" actual
  shift 2
  actual="$(curl -sS --max-time 20 --user-agent "$browser_agent" -D "$scratch/headers" -o "$scratch/body" \
    -w '%{http_code}' "$@" "$site$path")"
  if [[ "$actual" != "$expected" ]]; then
    printf 'HTTP %s, expected %s at %s\n' "$actual" "$expected" "$path" >&2
    exit 1
  fi
  grep -Eiq '^x-robots-tag:.*noindex' "$scratch/headers"
}

uncached() {
  grep -Eiq '^cache-control:.*no-store' "$scratch/headers"
  if grep -Eiq '^cf-cache-status:[[:space:]]*hit' "$scratch/headers"; then
    exit 1
  fi
}

request 200 /
# The static binding may hit its versioned cache. HTML sent to browsers is no-store.
grep -Eiq '^cache-control:.*no-store' "$scratch/headers"
grep -Eiq '^content-security-policy:.*script-src' "$scratch/headers"
asset="$(python3 - "$scratch/body" <<'PY'
import re, sys
with open(sys.argv[1]) as html:
    print(re.search(r'/_astro/[a-zA-Z0-9_.-]+\.js', html.read()).group())
PY
)"
request 200 "$asset"
grep -Eiq '^cache-control:.*immutable' "$scratch/headers"
request 308 /travel
uncached
request 404 /_astro/missing.js
uncached
request 404 /internal/v1/content/document
request 404 /download/android.apk
uncached
request 200 /login
uncached
grep -Eiq '^content-security-policy:.*script-src' "$scratch/headers"
request 200 /login.js
uncached
request 200 /api/login/session
uncached
request 200 /api/health
uncached
request 401 /api/v1/content/document
uncached
request 403 /api/login/request -H 'Origin: https://example.invalid' \
  -H 'Content-Type: application/json' --data '{}'
uncached
if grep -Eiq '^access-control-allow-' "$scratch/headers"; then exit 1; fi
request 401 /mcp
uncached
request 401 /mcp -H 'Authorization: Bearer universe-smoke-invalid'
uncached
grep -Fxq 'MCP bearer required' "$scratch/body"

site="$origin"
request 403 /api/health
uncached
request 403 /api/health -H 'X-Universe-Origin-Token: invalid'
uncached
printf '%s\n' 'Staging smoke checks passed'
