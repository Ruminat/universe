#!/usr/bin/env bash
# Called only by the local release timer with its verified build directory.
set -euo pipefail
umask 077
here=$(cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=release-state.sh
source "$here/release-state.sh"
root=/srv/universe-cutover-c724659
state=/var/lib/universe-production
api=universe-api-turso.service
mcp=universe-mcp-prod.service
revision=${1:?commit required}
build=${2:?build directory required}
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]
[[ ! -e "$root/maintenance" ]]
work=$(mktemp -d /var/tmp/universe-release.XXXXXXXX)
maintenance=0
swapping=0
ready() {
  local expected=${1:-} deadline=$((SECONDS + 45)) allow_legacy=false
  # A previous binary deployed before readiness was added has no such route.
  if [[ -z "$expected" ]]; then allow_legacy=true; fi
  while (( SECONDS < deadline )); do
    if curl -fsS --max-time 2 -D "$work/headers" -o /dev/null http://127.0.0.1:18192/api/health 2>/dev/null &&
      [[ $(curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:18193/mcp) == 401 ]] &&
      { [[ -z "$expected" ]] || grep -Eiq "^x-universe-api-release: $expected[[:space:]]*$" "$work/headers"; } &&
      backend_databases_ready 3 "$allow_legacy"; then
      return 0
    fi
    sleep 1
  done
  return 1
}
cleanup() {
  local status=$?
  trap - EXIT HUP INT TERM
  if ((maintenance)); then
    if ((swapping)); then
      systemctl stop "$mcp" "$api"
      for name in universe-api universe-mcp; do
        [[ ! "$root/.previous/$name" -ef "$root/$name" ]] || continue
        ln -f "$root/.previous/$name" "$root/.$name.restore"
        mv -fT "$root/.$name.restore" "$root/$name"
      done
    fi
    if systemctl start "$api" "$mcp" && ready; then
      rm -f "$root/maintenance"
      echo 'Previous backend is serving again' >&2
    else
      echo 'Maintenance retained. Recover using the verified pre-release backup.' >&2
    fi
  fi
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
chmod 0711 "$work"
for name in universe-api universe-mcp migrate-storage; do
  [[ ! -L "$build/$name" && -f "$build/$name" && -x "$build/$name" ]]
  install -m 0755 "$build/$name" "$work/$name"
done
echo "Preparing backend release $revision"
timeout 8m "$here/backup.sh" "$work/before"

# Validate both sets of migrations on restored data before taking writers offline.
install -d -o nobody -m 0700 "$work/rehearsal"
for schema in universe mcp; do
  install -m 0600 -o nobody "$work/before/$schema.sqlite" "$work/rehearsal/$schema.sqlite"
  systemd-run --quiet --wait --pipe --collect -p User=nobody -p PrivateNetwork=yes \
    -p NoNewPrivileges=yes -p ProtectHome=yes -p ProtectSystem=strict \
    -p "ReadWritePaths=$work/rehearsal" "$work/migrate-storage" \
    -schema "$schema" -sqlite "$work/rehearsal/$schema.sqlite" >/dev/null
done
echo 'Both migrations passed on restored databases'
phase=${3:?schema phase required}
live_headers=$(curl -fsS --max-time 5 -D - -o /dev/null http://127.0.0.1:18192/api/health) || live_headers=
if [[ "$phase" != prepare && "$phase" != legacy ]]; then
  rollback=$("$here/schema-010-phase.sh" "$phase" "$revision" "${4:?schema checksum required}" <<< "$live_headers")
  pid=$(systemctl show --property=MainPID --value "$api")
  [[ "$rollback" == "$phase" && "$pid" =~ ^[1-9][0-9]*$ && "/proc/$pid/exe" -ef "$root/universe-api" ]] || { echo "Live rollback target changed" >&2; exit 1; }
fi
install -d -m 0700 "$root/.previous"
for name in universe-api universe-mcp; do
  if [[ ! "$root/$name" -ef "$root/.previous/$name" ]]; then
    ln -f "$root/$name" "$root/.previous/$name"
  fi
  install -m 0755 "$work/$name" "$root/.$name.new"
done
(set -o noclobber; : > "$root/maintenance")
maintenance=1
# Only a release that has blocked traffic can receive a sticky failure marker.
printf '%s\n' "$revision" > "$state/failed-cutover.new"
mv -fT "$state/failed-cutover.new" "$state/failed-cutover"
echo "Production cutover started for $revision"
stop_release_services "$live_headers" "$mcp" "$api"
timeout 8m "$here/backup.sh" "$work/frozen" "$work/before"
swapping=1
for name in universe-api universe-mcp; do
  mv -fT "$root/.$name.new" "$root/$name"
done
# Each service migrates its own Turso database before opening its listener.
systemctl start "$api" "$mcp"
ready "$revision" || { echo 'API or MCP readiness check failed' >&2; exit 1; }
for pair in "$api:universe-api" "$mcp:universe-mcp"; do
  pid=$(systemctl show --property=MainPID --value "${pair%:*}")
  [[ "$pid" =~ ^[1-9][0-9]*$ && "/proc/$pid/exe" -ef "$root/${pair#*:}" ]]
done
rm -- "$root/maintenance"
maintenance=0
echo "Production API, MCP and migrations verified for $revision"
