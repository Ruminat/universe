#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/../.." && pwd)"
scratch="$(mktemp -d)"
nginx_pid=''
mcp_pid=''
worker_pid=''
cleanup() {
  for pid in "$worker_pid" "$mcp_pid" "$nginx_pid"; do
    if [[ -n "$pid" ]]; then
      kill -TERM "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -rf "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

cd "$root"
if [[ "${UNIVERSE_TEST_PREBUILT:-}" != 1 ]]; then
  npm run build:web
  node deploy/staging/prepare-assets.mjs
fi
for ((attempt=0;attempt<120;attempt++)); do
  if curl -fsS http://127.0.0.1:18090/api/health >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:18090/api/health >/dev/null

token=staging-edge-fixture-token-not-valid-outside-tests
printf '~^%s$ 1;\n' "$token" > "$scratch/origin-token.map"
sed -e "s|/srv/universe-staging/secrets/nginx-origin-token.map|$scratch/origin-token.map|" \
  -e 's|universe-origin-staging.shrek-labs.ru|127.0.0.1|' \
  -e 's|127.0.0.1:18091|127.0.0.1:18491|' \
  -e 's|127.0.0.1:18092|127.0.0.1:18090|' \
  -e 's|127.0.0.1:18093|127.0.0.1:18493|' \
  deploy/staging/nginx.conf > "$scratch/staging.conf"
cat > "$scratch/nginx.conf" <<CONF
daemon off;
pid $scratch/nginx.pid;
error_log stderr warn;
events {}
http {
    client_body_temp_path $scratch/body;
    proxy_temp_path $scratch/proxy;
    fastcgi_temp_path $scratch/fastcgi;
    uwsgi_temp_path $scratch/uwsgi;
    scgi_temp_path $scratch/scgi;
    include $scratch/staging.conf;
}
CONF
nginx -p "$scratch/" -c "$scratch/nginx.conf" &
nginx_pid=$!
node tests/staging/mcp-fixture.mjs &
mcp_pid=$!

printf 'ORIGIN_TOKEN=%s\n' "$token" > "$scratch/.env"
WRANGLER_SEND_METRICS=false node node_modules/wrangler/bin/wrangler.js dev \
  --local --config deploy/staging/wrangler.jsonc --ip 127.0.0.1 --port 14321 \
  --local-protocol https --https-cert-path ignored/playwright-api/dev.crt \
  --https-key-path ignored/playwright-api/dev.key --infer-origin-from-routes=false \
  --var PUBLIC_ORIGIN:https://localhost:14321 --var ORIGIN_URL:http://127.0.0.1:18491 \
  --env-file "$scratch/.env" --log-level none --persist-to "$scratch/worker" &
worker_pid=$!
wait "$worker_pid"
