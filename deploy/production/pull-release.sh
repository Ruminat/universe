#!/usr/bin/env bash
set -euo pipefail
umask 077
state=/var/lib/universe-production
root=/srv/universe-cutover-c724659
here=$(cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=release-state.sh
source "$here/release-state.sh"
repo=git@github.com:Ruminat/my-universe.git
ref=refs/tags/universe-production-candidate
exec 9>/run/lock/universe-production-release
flock -n 9 || exit 0
export GIT_SSH_COMMAND="/usr/bin/ssh -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$state/known_hosts -i $state/repository-key"
if [[ ! -d "$state/repository.git" ]]; then
  git init --bare --quiet "$state/repository.git"
fi
# The ref is advanced by Codecheck only after checks on main. No checked-out
# repository scripts or hooks are executed with operator privileges.
revision=$(git ls-remote --refs "$repo" "$ref" | cut -f1)
[[ -n "$revision" ]] || exit 0
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]
reconcile_release "$state" "$root"
[[ ! -e "$root/maintenance" ]] || exit 0
live=
if [[ -s "$state/live" ]]; then live=$(cat "$state/live"); fi
if [[ "$live" == "$revision" ]]; then exit 0; fi
if [[ -n "$live" && -s "$root/reused-backend" && $(cat "$root/reused-backend") == "$revision $live" ]]; then exit 0; fi
if [[ -f "$state/failed-cutover" && $(cat "$state/failed-cutover") == "$revision" ]]; then exit 0; fi
if [[ -f "$state/failed" && $(cat "$state/failed") == "$revision" ]] &&
  (( $(date +%s) - $(stat -c %Y "$state/failed") < 300 )); then exit 0; fi
git --git-dir="$state/repository.git" -c core.hooksPath=/dev/null fetch --no-tags "$repo" refs/heads/main
git --git-dir="$state/repository.git" merge-base --is-ancestor "$revision" FETCH_HEAD
if [[ -n "$live" ]]; then
  git --git-dir="$state/repository.git" merge-base --is-ancestor "$live" "$revision"
  headers=$(curl -fsS --max-time 5 -D - -o /dev/null http://127.0.0.1:18192/api/health) || headers=
  if backend_matches "$state/repository.git" "$live" "$revision" "$headers"; then
    backend_databases_ready 2 false || exit 0
    printf '%s %s\n' "$revision" "$live" > "$root/reused-backend.new"
    chmod 0644 "$root/reused-backend.new"
    mv -fT "$root/reused-backend.new" "$root/reused-backend"
    echo "Reusing backend $live for release $revision"
    exit 0
  fi
fi
work=$(mktemp -d /var/lib/universe-build-work/build.XXXXXXXX)
cleanup() {
  local status=$?
  rm -rf "$work"
  if (( status )); then printf '%s\n' "$revision" > "$state/failed"; fi
  exit "$status"
}
trap cleanup EXIT
phase=legacy
checksum=
migration=apps/api/internal/storage/migrations/universe/010.sql
if git --git-dir="$state/repository.git" cat-file -e "$revision:$migration"; then
  checksum=$(git --git-dir="$state/repository.git" show "$revision:$migration" | sha256sum | cut -d' ' -f1)
  phase=prepare
  if [[ -n "$live" ]]; then
    phase=$("$here/schema-010-phase.sh" "$live" "$revision" "$checksum" <<< "$headers")
  fi
fi
chgrp universe-build "$work"
chmod 0710 "$work"
# Only the API sources go into the unprivileged build. Source archives are unpacked
# by that same identity. The Git SSH key and all service EnvironmentFiles are root-only.
git --git-dir="$state/repository.git" archive "$revision" apps/api mise.toml > "$work/source.tar"
chgrp universe-build "$work/source.tar"
chmod 0440 "$work/source.tar"
install -d -m 0700 -o universe-build "$work/build"
systemd-run --quiet --wait --pipe --collect -p User=universe-build -p NoNewPrivileges=yes \
  -p ProtectSystem=strict -p ProtectHome=yes -p PrivateTmp=yes -p PrivateDevices=yes \
  -p "ReadWritePaths=$work/build" -p CacheDirectory=universe-go-build -p CacheDirectoryMode=0700 \
  -p CPUQuota=75% -p MemoryMax=610M -p MemorySwapMax=1G -p Nice=12 \
  "$here/build-backend.sh" "$revision" "$work" "$phase" 1
"$here/deploy-backend.sh" "$revision" "$work/build" "$phase" "$checksum"
record_live_release "$state" "$revision" "$root"
