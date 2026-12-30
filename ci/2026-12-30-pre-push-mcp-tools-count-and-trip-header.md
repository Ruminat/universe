# Pre-push упал на TestMCPReadWriteReplayAndRevocation и TestHeaderIndexFollowsRecordsAndIsolatesAccounts

Статус: открыта (исправление проверяется)

## Что упало

- Коммит `82d2174` (изменения из `4c24eb1`), локальный `git push origin main` (pre-push), 2026-12-30.
- Шаг `Go tests`:
  - `TestMCPReadWriteReplayAndRevocation` (`apps/api/mcp_integration_test.go:69`): `tool discovery failed: <nil>`.
  - `TestHeaderIndexFollowsRecordsAndIsolatesAccounts` (`apps/api/internal/storage/content_summary_test.go:428`): `unexpected trip preview` с `Header:{"title":"Journey","summary":"Preview","from":"2042-01-01","to":null,"color":null,"icon":null}`.

## Почему

1. В коммите `4c24eb1` были добавлены 4 новых MCP-инструмента для композитных страниц (`list_widgets`, `upsert_page_block`, `delete_page_block`, `reorder_page_blocks`), но счётчик `wantTools := 21` в `apps/api/mcp_integration_test.go` не был обновлён до `25`.
2. В том же коммите миграция `apps/api/internal/storage/migrations/content_index/005.sql` добавила поля `color` и `icon` в JSON заголовка `trip` в `content_header_index`, но точное строковое сравнение `trip.Header` в `content_summary_test.go` осталось от старой схемы.

## Почему не поймала предыдущая проверка

При работе над `4c24eb1` пользователь попросил отложить полный прогон тестов до локального осмотра UI, поэтому запускались только `go build ./...`, `go vet ./...` и целевой `TestSpaceSectionsAndPagesThroughMCPAndAPI`.

## Чем закончилось

Обновлены ожидания в `apps/api/mcp_integration_test.go` (`wantTools := 25` + вывод фактического числа инструментов в ошибке) и `apps/api/internal/storage/content_summary_test.go`. Проверяется повторным прогоном `test:go` и `git push`.
