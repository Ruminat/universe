#!/usr/bin/env bash

release_follows_live() {
  local state=$1 live=$2 candidate=$3
  [[ "$live" =~ ^[a-f0-9]{40}$ && "$candidate" =~ ^[a-f0-9]{40}$ ]] || return 1
  if git --git-dir="$state/repository.git" merge-base --is-ancestor "$live" "$candidate"; then
    return 0
  else
    [[ $? == 1 ]] || return 1
  fi
  # An operator can authorize the exact pair for the first public release.
  if [[ -f "$state/history-cutover" && $(cat "$state/history-cutover") == "$live $candidate" ]]; then
    return 0
  fi
  echo "Candidate does not descend from the live backend" >&2
  return 1
}

stop_release_services() {
  local live_headers=$1 mcp=$2 api=$3
  if ! grep -Eiq '^x-universe-api-shutdown: graceful[[:space:]]*$' <<< "$live_headers"; then
    sleep 10
  fi
  # An accepted MCP request may still need the direct upstream API.
  systemctl stop "$mcp" || return 1
  systemctl stop "$api"
}

serving_backend_revision() {
  local headers=$1
  awk 'tolower($1) == "x-universe-api-release:" { sub(/\r$/, "", $2); print $2 }' <<< "$headers"
}

backend_matches() {
  local repository=$1 serving=$2 candidate=$3 headers=$4
  [[ "$serving" =~ ^[a-f0-9]{40}$ && "$candidate" =~ ^[a-f0-9]{40}$ ]] || return 1
  [[ "$(serving_backend_revision "$headers")" == "$serving" ]] || return 1
  [[ "$serving" != "$candidate" ]] || return 0
  grep -Eiq '^x-universe-backend-reuse: 1[[:space:]]*$' <<< "$headers" &&
    git --git-dir="$repository" merge-base --is-ancestor "$serving" "$candidate" &&
    git --git-dir="$repository" diff --quiet "$serving" "$candidate" -- apps/api mise.toml deploy/production/build-backend.sh
}

backend_approved() {
  local repository=$1 candidate=$2 headers=$3 serving
  serving=$(serving_backend_revision "$headers")
  backend_matches "$repository" "$serving" "$candidate" "$headers" || return 1
  [[ "$serving" == "$candidate" ]] ||
    grep -Eiq "^x-universe-ready-candidate: $candidate[[:space:]]*$" <<< "$headers"
}

database_ready() {
  local port=$1 timeout=$2 allow_legacy=$3 status
  status=$(curl -s --max-time "$timeout" -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/internal/ready") || return 1
  [[ "$status" == 204 || ( "$allow_legacy" == true && "$status" == 404 ) ]]
}

backend_databases_ready() {
  local timeout=${1:-2} allow_legacy=${2:-false}
  database_ready 18192 "$timeout" "$allow_legacy" && database_ready 18193 "$timeout" "$allow_legacy"
}

record_live_release() {
  local state=$1 revision=$2 root=${3:-}
  printf '%s\n' "$revision" > "$state/live.new"
  mv -f "$state/live.new" "$state/live"
  rm -f "$state/failed" "$state/failed-cutover" "$state/reused-backend"
  if [[ -n "$root" ]]; then rm -f "$root/reused-backend"; fi
}

reconcile_release() {
  local state=$1 root=$2 attempted headers
  [[ -s "$state/failed-cutover" && ! -e "$root/maintenance" ]] || return 0
  attempted=$(cat "$state/failed-cutover")
  [[ "$attempted" =~ ^[a-f0-9]{40}$ ]] || return 0
  headers=$(curl -fsS --max-time 2 -D - -o /dev/null http://127.0.0.1:18192/api/health) || return 0
  grep -Eiq "^x-universe-api-release: $attempted[[:space:]]*$" <<< "$headers" || return 0
  # The child can open traffic just before the parent records the release.
  # A still-frozen or rolled-back child must retain its failure marker.
  backend_databases_ready 2 false || return 0
  record_live_release "$state" "$attempted" "$root"
  echo "Recovered production release bookkeeping for $attempted"
}
