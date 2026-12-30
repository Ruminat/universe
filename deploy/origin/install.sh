#!/usr/bin/env bash
# Install one Universe origin from a reviewed copy on the VPS.
set -euo pipefail
[[ $EUID == 0 ]]
case "${1:-}" in
  staging)
    origin_host=universe-vps-staging.shrek-labs.ru
    ingress_host=universe-origin-staging.shrek-labs.ru
    ingress_port=18091 ;;
  production)
    origin_host=universe-vps.shrek-labs.dev
    ingress_host=universe-origin.shrek-labs.ru
    ingress_port=18191 ;;
  *) echo 'Usage: install.sh staging|production' >&2; exit 2 ;;
esac
export origin_host ingress_host ingress_port
here=$(cd -- "$(dirname -- "$0")" && pwd)
config="/etc/nginx/conf.d/${origin_host}.conf"
work=$(mktemp -d /etc/nginx/conf.d/.universe-origin.XXXXXX)
trap 'rm -rf -- "$work"' EXIT
exec 9>/run/lock/universe-origin-install
flock -x 9

apply_config() {
  if cmp -s "$work/new" "$config"; then return; fi
  if [[ -f $config ]]; then cp -p "$config" "$work/previous"; fi
  install -m 0644 "$work/new" "$work/install"
  mv -fT "$work/install" "$config"
  if nginx -t && systemctl reload nginx; then return; fi
  if [[ -f $work/previous ]]; then mv -fT "$work/previous" "$config"; else rm -f -- "$config"; fi
  nginx -t && systemctl reload nginx
  return 1
}

envsubst '${origin_host}' < "$here/http.conf.template" > "$work/http"
cert="/etc/letsencrypt/live/$origin_host"
if [[ ! -s $cert/fullchain.pem ]]; then
  cp "$work/http" "$work/new"
  apply_config
fi
certbot certonly --non-interactive --keep-until-expiring --webroot -w /var/www/letsencrypt \
  --cert-name "$origin_host" -d "$origin_host" --deploy-hook 'nginx -t && systemctl reload nginx'
cat "$work/http" > "$work/new"
envsubst '${origin_host} ${ingress_host} ${ingress_port}' < "$here/https.conf.template" >> "$work/new"
apply_config
systemctl enable --now certbot.timer
