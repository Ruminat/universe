# HTTPS от Worker до VPS

| Окружение  | Проксируемая A-запись              | Внутренний nginx | Служба для отката            |
| ---------- | ---------------------------------- | ---------------- | ---------------------------- |
| Staging    | universe-vps-staging.shrek-labs.ru | 127.0.0.1:18091  | cloudflared-universe-staging |
| Production | universe-vps.shrek-labs.dev        | 127.0.0.1:18191  | cloudflared-universe-prod    |

Оба имени указывают на публичный IPv4 одного VPS. Worker передаёт свой `ORIGIN_TOKEN` на HTTPS-имя из `ORIGIN_URL`. Общий nginx принимает соединения с адресов Cloudflare и передаёт запрос на внутренний nginx окружения с его настроенным заголовком Host. Там проверяются токен, доступные маршруты, лимиты запросов и режим обслуживания production. API и MCP слушают только loopback.

## Установка одного окружения

1. В Cloudflare укажите для имени из таблицы proxied A на IPv4 VPS, режим SSL/TLS Full (strict) и Cache Rule с Bypass cache. Если правило уже охватывает прежнее имя Tunnel, добавьте новое имя в то же условие. Проверьте отсутствие Worker route или Access login для origin и доступность HTTP-01 через Cloudflare.
2. Установите на VPS nginx, Certbot с webroot, envsubst и systemd. Нужны существующий аккаунт Let's Encrypt, каталог `/var/www/letsencrypt`, [список разрешённых сетей Cloudflare](../cloudflare-only.conf) в `/etc/nginx/snippets/cloudflare-only.conf` и работающий внутренний nginx окружения.
3. Из проверенной копии этого каталога на VPS запустите `sudo bash install.sh staging` или `sudo bash install.sh production`. Установщик открывает HTTP-01 на порту 80, получает отдельный сертификат имени и подключает его к nginx на 443. После продления Certbot проверяет конфигурацию и перечитывает сертификат через reload nginx. Проверьте таймер `systemctl list-timers certbot.timer` и один раз запустите репетицию для нужного имени.

```bash
sudo certbot renew --cert-name universe-vps-staging.shrek-labs.ru --dry-run --run-deploy-hooks --no-random-sleep-on-renew
```

4. Через HTTPS нового origin проверьте `/api/health`: без токена и с неверным токеном ожидается 403, с токеном данного окружения — 200 и JSON со статусом `ok`. Проверьте `Cache-Control: private, no-store`, отсутствие cache HIT и отказ подключения напрямую к портам API и MCP. На production с origin-токеном проверьте также совпадение `X-Universe-API-Release` с действующим API. Сохраняйте origin-токен в приватном окружении процесса проверки.
5. Зафиксируйте прежний Worker version ID. Установите новый HTTPS origin в соответствующем Wrangler-конфиге. В production версию переключает штатный workflow после проверки backend. Убедитесь, что через публичное имя работают login, API, OAuth discovery и MCP. После проверки остановите и отключите через `systemctl disable --now` только службу Tunnel этого окружения. Повторите публичный smoke при остановленном коннекторе.

## Возврат на Tunnel

Сохраните прежние DNS, настройки Tunnel, токен и unit. Запустите `systemctl enable --now` для службы из таблицы. Дождитесь регистрации соединения и подтвердите ответ API через прежнее имя (`universe-origin-staging.shrek-labs.ru` или `universe-origin.shrek-labs.ru`) с токеном окружения. Переключите Worker на сохранённую версию, если она совместима с текущим API, либо выпустите текущий Worker с прежним `ORIGIN_URL`. Для следующих деплоев верните это значение в Wrangler-конфиг. Проверьте публичные API и MCP.
