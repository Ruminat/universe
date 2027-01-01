# Universe staging

`universe-staging.shrek-labs.ru` — отдельный Cloudflare Worker Custom Domain. Worker отдаёт HTML-оболочки Astro (`no-store`, CSP с хешами скриптов) и `/_astro/*` (`immutable`), проксирует `/login.js` и `/api/*` в Go API, а `/mcp` — в отдельный процесс MCP (без передачи cookie в MCP и `ORIGIN_TOKEN` в Go). `/internal/v1` и раздача APK через Worker закрыты. Внешний лимит тела в Worker: 512 KiB для REST и 1 MiB для `/mcp`. Worker ходит на VPS через `universe-vps-staging.shrek-labs.ru` ([настройка HTTPS-входа](../origin/README.md)).

## Стенд на VPS

Каталог `/srv/universe-staging` принадлежит `root`, рабочие подкаталоги (`bin`, `uploads`, `data`) — пользователю `universe-staging`, процесс MCP — `universe-mcp-staging`. Все сервисы слушают только loopback:

- `127.0.0.1:18091` — изолированный nginx (`universe-nginx-staging.service`, проверяет `ORIGIN_TOKEN` из `secrets/nginx-origin-token.map`);
- `127.0.0.1:18092` — API (`universe-api-staging.service`, `UNIVERSE_CARDS_KEY_FILE`, `secrets/auth.env` с `UNIVERSE_AUTH_ORIGIN=https://universe-staging.shrek-labs.ru`); для синтетической почты подключается drop-in `universe-api-staging-synthetic.conf`;
- `127.0.0.1:18093` — MCP (`universe-mcp-staging.service`, см. [MCP.md](MCP.md)).

Для многопользовательской проверки с реальной почтой и Turso сервисы переключаются через systemd drop-in на `-turso`, отдельные базы Universe и MCP, тестовый ключ Resend и `UNIVERSE_AUTH_INVITES=1`. Синтетическая репетиция на двух одноразовых базах Turso (`universe-rehearsal-*` и `universe-mcp-rehearsal-*`) запускается в `apps/api`: `UNIVERSE_TEST_TURSO_REHEARSAL=1 go test -count=1 -run '^TestTursoAccountRehearsal$' -v .`.

## Выкладка и откат

- GitHub Environments: `universe-web-staging` (`CF_STAGING_ACCOUNT_ID`, `CF_STAGING_WORKERS_TOKEN`) и `universe-api-staging` (`STAGING_SSH_HOST`, `STAGING_SSH_KEY`, `STAGING_SSH_KNOWN_HOSTS`). Оба staging-workflow запускаются вручную и перепроверяют SHA через Codecheck.
- Ручная проверка и деплой Worker: `npm run build:web && node deploy/staging/prepare-assets.mjs`, затем `npm exec -- wrangler deploy --config deploy/staging/wrangler.jsonc --no-autoconfig --no-upload-source-maps` и `bash deploy/staging/smoke.sh`.
- Откат Worker: `npm exec -- wrangler rollback "<version-id>" --config deploy/staging/wrangler.jsonc --yes`.
- Откат API: скрипт выкладки сохраняет `/srv/universe-staging/bin/universe-api.previous` и возвращает его при сбое readiness (при несовместимой схеме восстановите SQLite стенда из снимка).
