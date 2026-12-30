#!/usr/bin/env bash
set -euo pipefail
umask 077
root=/srv/universe-staging
binary="$root/bin/universe-api"
upload="${1:?staging upload filename required}"
[[ "$upload" =~ ^universe-api\.[0-9]+\.[0-9]+$ ]]
incoming="$root/uploads/$upload"
[[ -f "$incoming" && ! -L "$incoming" ]]

exec 9>"$root/bin/deploy.lock"
flock -x 9
staged="$(mktemp "$root/bin/.universe-api.XXXXXX")"
rollback=0
cleanup() {
  local status=$?
  if ((rollback)); then
    if [[ -f "$binary.previous" ]]; then
      mv -f -- "$binary.previous" "$binary" &&
        sudo -n systemctl restart universe-api-staging.service || status=1
    else
      sudo -n systemctl stop universe-api-staging.service || status=1
      rm -f -- "$binary" || status=1
    fi
  fi
  rm -f -- "$staged" "$staged.previous" "$incoming"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
install -m 0755 -- "$incoming" "$staged"
if [[ -f "$binary" ]]; then
  cp -p -- "$binary" "$staged.previous"
  mv -f -- "$staged.previous" "$binary.previous"
fi
rollback=1
mv -f -- "$staged" "$binary"

if sudo -n systemctl restart universe-api-staging.service; then
  for ((attempt=0; attempt<15; attempt++)); do
    if curl --fail --silent --max-time 1 http://127.0.0.1:18092/api/health >/dev/null; then
      rollback=0
      exit 0
    fi
    sleep 1
  done
fi
exit 1
