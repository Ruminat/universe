# Автодеплой Universe

После успешного Codecheck GitHub помечает вершину `main` тегом `universe-production-candidate`. VPS каждые 30 секунд проверяет тег через read-only Deploy Key (входящий доступ из CI на VPS не нужен).

## Цикл выкладки

1. VPS собирает `universe-api`, `universe-mcp` и `migrate-storage` из одного коммита под изолированным системным пользователем (версия Go берётся из `mise.toml`).
2. До остановки сервисов VPS снимает SQL-экспорты обеих баз Turso (`universe` и `mcp`), восстанавливает их в отдельные SQLite, проверяет схемы, число строк, ревизии, `integrity_check` и внешние ключи. Архив с обеими базами, текущими бинарниками, конфигами и серверным ключом карточек (`/srv/universe/secrets/vault.key` или `UNIVERSE_CARDS_KEY_FILE`) шифруется, загружается через `rclone` в `shrek-labs-backups/universe-releases`, скачивается обратно и сверяется побайтно.
3. Новый мигратор проверяется на локальных копиях. Затем nginx включает режим обслуживания, штатно завершаются `universe-mcp` и `universe-api`, при изменении баз снимается финальный архив.
4. Systemd запускает новые бинарники; каждый сервис применяет миграции в своей Turso до открытия порта и проходит `GET /internal/ready` на loopback. После проверки SHA и MCP открывается вход.
5. GitHub ждёт нужный `X-Universe-API-Release` на публичном `/api/health`, публикует Cloudflare Worker `universe-production` и при сбое откатывает Worker на предыдущую версию. Новый backend обязан поддерживать предыдущий веб.

**Переиспользование backend:** если запущенный API отдаёт `X-Universe-Backend-Reuse: 1`, его SHA является предком кандидата, а `apps/api`, `mise.toml` и `deploy/production/build-backend.sh` не менялись и обе базы проходят readiness, VPS пропускает пересборку и записывает пару SHA в `reused-backend`. API подтверждает это заголовком `X-Universe-Ready-Candidate` на `/api/health?candidate=<SHA>`.

**Домены:** production работает на `https://universe.shrek-labs.dev` (`UNIVERSE_AUTH_ORIGIN` у API и `-origin` у MCP). Прежний маршрут `universe.shrek-labs.ru/*` перенаправляет на `.dev`. Раздача `/download/android.apk` идёт через production ingress ([подпись и публикация APK](../../docs/android.md#подпись-и-публикация)), связь Worker → VPS описана в [origin/README.md](../origin/README.md).

## Настройка VPS и GitHub

- В приватном `EnvironmentFile` службы `universe-api-turso.service` задаются `UNIVERSE_AUTH_EMAIL` (владелец), `UNIVERSE_ADMIN_EMAILS` (администратор; если пусто — админка закрыта) и `UNIVERSE_AUTH_INVITES=1` (выдача приглашений).
- В GitHub Environment `universe-web-production` (ветка `main`) задаются `CF_PRODUCTION_ACCOUNT_ID` и секрет `CF_PRODUCTION_WORKERS_TOKEN`. Автовыкладку включает репозиторная переменная `UNIVERSE_PRODUCTION_DEPLOY_ENABLED=true`.
- На VPS в `/var/lib/universe-production` (`0700`) лежат `public-repository-key` (read-only Deploy Key `Ruminat/universe`) и `known_hosts`, а в `/opt/universe-go-1.27.2` — стартовый Go для загрузки toolchain из `mise.toml`. Установка и обновление управляющих скриптов и `universe-release.timer`: `sudo bash install.sh` из `deploy/production/`.

## Диагностика и репетиции

- Публичный smoke: `python3 deploy/production/smoke.py --public-only` (проверяет Cloudflare, `/api/health`, заголовки кэша и `401` на приватном API и `/mcp`). Для сквозного замера `general_first_card_ms` передайте `UNIVERSE_MONITOR_ACCOUNT_ID` и `UNIVERSE_MONITOR_SESSION` отдельного аккаунта с синтетическим документом `universe-monitor`.
- Репетиция двухфазного перехода схемы `009 → 010`: `bash scripts/rehearse-phrasebook.sh`. Целевые репетиции на одноразовых базах Turso (`universe-*-rehearsal-*`, удалять сразу после прогона) запускаются из `apps/api` тестами `TestTursoContentSummaryRehearsal`, `TestTursoOAuthLostCommitResponse` и `TestTursoFullOAuthRehearsal` через соответствующие флаги `UNIVERSE_TEST_TURSO_*`.

## Если релиз остановился

- Журнал выкладки: `journalctl -u universe-release.service`. Сбой бэкапа или проверки мигратора прерывает релиз до остановки живых сервисов.
- Сбой запуска или readiness после переключения автоматически возвращает бинарники из `.previous` (изменения схемы БД должны быть обратно совместимы с предыдущим бинарником; см. [правила миграций](../../docs/storage.md)).
- Если попытка уже прерывала трафик, SHA записывается в `/var/lib/universe-production/failed-cutover` до выхода нового кандидата (для повтора того же SHA удалите маркер под блокировкой `/run/lock/universe-production-release`).
- Если старые бинарники не совместимы с уже применённой схемой, nginx остаётся в `503` (`maintenance`). Расшифруйте архив релиза (путь указан в журнале) своим age-ключом, восстановите SQLite в отдельные базы, переключите `EnvironmentFile` и снимите `maintenance` только после проверки API и MCP на loopback.
