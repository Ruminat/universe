#!/usr/bin/env bash
set -euo pipefail
umask 077
out=${1:?private snapshot directory required}
install -d -m 0700 "$out"
root=srv/universe-cutover-c724659
here=$(cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
python3 "$here/turso-snapshot.py" "$out"
if [[ -n ${2:-} ]] && cmp -s "$out/universe.sqlite" "$2/universe.sqlite" && cmp -s "$out/mcp.sqlite" "$2/mcp.sqlite"; then
  echo 'Frozen databases match the verified backup'
  exit 0
fi
# The current and previous private card envelopes still require the original
# wrapping key. Include the file itself, never just a symlink to its target.
cards_key=${UNIVERSE_CARDS_KEY_FILE:-/srv/universe/secrets/vault.key}
[[ $cards_key = /* && -f $cards_key && -s $cards_key && ! -L $cards_key ]] || {
  echo 'Private card key file missing or invalid' >&2
  exit 1
}
tar -czf "$work/restore.tar.gz" -C "$out" universe.sqlite mcp.sqlite \
  -C / "$root"/{universe-api,universe-mcp,api.env,mcp.env} \
  srv/universe/secrets/auth.env "${cards_key#/}" \
  etc/systemd/system/{universe-api-turso,universe-mcp-prod}.service
# The operator's permanent recovery identity stays off the VPS. The ephemeral
# second recipient allows each release to actually decrypt the uploaded bytes.
age-keygen -o "$work/check.key" 2>/dev/null
check_recipient=$(age-keygen -y "$work/check.key")
age -R /etc/backup/age-recipient.txt -r "$check_recipient" \
  -o "$work/restore.age" "$work/restore.tar.gz"
remote="gdrive:shrek-labs-backups/universe-releases/$(date -u +%Y%m%dT%H%M%SZ)-$(basename "$work").tar.gz.age"
export RCLONE_CONFIG=/etc/backup/rclone.conf
rclone copyto --immutable "$work/restore.age" "$remote"
rclone cat "$remote" | age -d -i "$work/check.key" | cmp -s "$work/restore.tar.gz" -
printf 'Verified backup: %s\n' "$remote"
