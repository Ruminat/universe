#!/usr/bin/env bash
# Install from an operator-reviewed copy on the VPS.
set -euo pipefail
[[ $EUID == 0 ]]
here=$(cd -- "$(dirname -- "$0")" && pwd)
state=/var/lib/universe-production
target=/usr/local/libexec/universe-production
[[ -s "$state/public-repository-key" && -s "$state/known_hosts" && -x /opt/universe-go-1.27.2/bin/go ]]
exec 9>/run/lock/universe-production-release
flock -x 9
if ! id universe-build >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin universe-build
fi
install -d -o root -g root -m 0711 /var/lib/universe-build-work
install -d -o root -g root -m 0755 "$target"
for script in backup.sh turso-snapshot.py schema-010-phase.sh build-backend.sh release-state.sh deploy-backend.sh pull-release.sh; do
  install -o root -g root -m 0755 "$here/$script" "$target/.$script.new"
  mv -fT "$target/.$script.new" "$target/$script"
done
for unit in universe-release.{service,timer}; do
  install -m 0644 "$here/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable --now universe-release.timer
