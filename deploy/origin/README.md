# HTTPS от Worker до VPS

| Окружение  | Проксируемая A-запись              | Внутренний nginx |
| ---------- | ---------------------------------- | ---------------- |
| Staging    | universe-vps-staging.shrek-labs.ru | 127.0.0.1:18091  |
| Production | universe-vps.shrek-labs.dev        | 127.0.0.1:18191  |

Оба имени указывают на публичный IPv4 VPS. Cloudflare Worker обращается к `ORIGIN_URL` по HTTPS и передаёт `ORIGIN_TOKEN`. Внешний nginx принимает трафик только из сетей Cloudflare ([cloudflare-only.conf](../cloudflare-only.conf)) и проксирует его во внутренний nginx окружения, который проверяет origin-токен, маршруты, лимиты и режим обслуживания. Процессы API и MCP слушают только loopback.

## Установка окружения

1. В Cloudflare создайте proxied A-запись на IPv4 VPS, включите SSL/TLS `Full (strict)` и Cache Rule с `Bypass cache` (без Worker route и Cloudflare Access на имени origin, чтобы работал HTTP-01).
2. На VPS должны быть установлены `nginx`, `certbot` (webroot `/var/www/letsencrypt`), `envsubst`, `/etc/nginx/snippets/cloudflare-only.conf` и запущен внутренний nginx окружения.
3. Из проверенной копии `deploy/origin/` запустите `sudo bash install.sh staging` или `sudo bash install.sh production`. Скрипт выпускает сертификат Let's Encrypt и подключает конфиг на 443 с reload-хуком после продления. Проверьте `certbot.timer` и сухой прогон `sudo certbot renew --cert-name <host> --dry-run --run-deploy-hooks`.
4. Убедитесь, что `/api/health` через HTTPS нового origin возвращает `403` без `ORIGIN_TOKEN` и `200` (`Cache-Control: private, no-store`) с токеном окружения, а порты API и MCP недоступны снаружи.
