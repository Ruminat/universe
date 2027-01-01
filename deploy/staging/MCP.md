# Universe MCP

MCP-сервер (`apps/api/cmd/universe-mcp`) работает по Streamable HTTP (ответы потоком SSE на `POST /mcp`) и использует собственную базу SQLite/Turso, отдельную от базы Universe. Актуальный список инструментов, их поля и ограничения определяются схемами в `apps/api/internal/mcpserver/`.

## Архитектура и безопасность

- Процесс `universe-mcp` слушает только loopback (`127.0.0.1:18093` на staging) и проверяет клиентский `Bearer` через loopback-вызов Universe API `POST /internal/v1/mcp-grant`.
- На каждую операцию Universe API выдаёт внутреннее одноразовое полномочие сроком до 30 секунд ровно с одним scope и ID владельца; в БД хранится только SHA-256 клиентского токена.
- В аудит MCP пишутся только ID аккаунта, ID гранта, scope, время и исход — без тел запросов и содержимого карточек.
- Для идемпотентных записей передавайте `idempotencyKey` и ожидаемую ревизию (`0` при создании, общая ревизия раздела для медицины).

## Вход в Codex через браузер

Подключение production Universe к Codex CLI через OAuth 2.0 Authorization Code + PKCE (`S256`):

```sh
codex mcp add universe --url https://universe.shrek-labs.dev/mcp --oauth-client-id codex
codex mcp login universe --scopes manage:universe
```

Профиль `manage:universe` открывает чтение, запись, историю и откат доступных через MCP разделов; часовой access token обновляется автоматически. Отозвать доступ можно в настройках аккаунта (`/login`). Для staging укажите `https://universe-staging.shrek-labs.ru/mcp` и отдельное имя подключения.

## Подключение ChatGPT Web и прямых Bearer-клиентов

- **ChatGPT Web (OAuth):** в окружении процесса **API** задаётся `UNIVERSE_CHATGPT_CLIENT_SECRET` для клиента `chatgpt` (callback `https://chatgpt.com/connector_platform_oauth_redirect`). Публичные метаданные доступны на `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-protected-resource` и `/.well-known/oauth-authorization-server` (`Cache-Control: private, no-store`). Сквозной локальный тест: `go test -run TestChatGPTOAuthAndTravelTools .` из `apps/api`.
- **Прямой Bearer-токен (Codex CLI / Claude Code):** выдаётся авторизованной сессией через `POST /api/v1/agents` с `{"audience":"mcp","scopes":[...],"lifetimeSeconds":86400}` ([подробнее о scopes](../../docs/api.md#доступ-агентов)) и передаётся клиенту через переменную окружения `UNIVERSE_MCP_TOKEN` (`Authorization: Bearer ${UNIVERSE_MCP_TOKEN}`).

## Сборка и запуск

```sh
cd apps/api && go build -trimpath -o ../../build/universe-mcp ./cmd/universe-mcp
```

Схему Universe API обновляйте до выкладки `universe-mcp`. Для Turso передайте `-turso` с `TURSO_MCP_DATABASE_URL` и `TURSO_MCP_AUTH_TOKEN` в `service.env` (`0600`), для локального запуска — `-sqlite /path/to/mcp.sqlite`, а также `-origin` публичного домена и `-universe` loopback-адреса API.
