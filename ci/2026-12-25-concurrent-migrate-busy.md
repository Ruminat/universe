# Параллельная миграция SQLite получала SQLITE_BUSY

Статус: закрыта

## Что упало

- Коммит `886a6d6`, Codecheck [51746391949](https://github.com/Ruminat/my-universe/actions/runs/51746391949), 2026-12-25.
- Задание `api`: `TestConcurrentMigrate`, `apps/api/internal/storage/migrate_test.go:240`, `database is locked (5) (SQLITE_BUSY)`.
- Браузерные шарды в этом прогоне прошли. Упал только Go-тест.
- Deploy Production [51746987431](https://github.com/Ruminat/my-universe/actions/runs/51746987431) пропущен.

## Почему

Две горутины одновременно вызывают `Migrate` на одной SQLite. Пока одна держит запись, вторая может исчерпать busy timeout и вернуть `SQLITE_BUSY`. Тест ждал успеха обеих миграций и не переживал краткую блокировку.

Тот же тест уже падал в отдельном прогоне `go test -race -count=1` при разборе окружения: из полного набора не прошёл только он, сообщений data race не было. На GitHub CI всегда запускает Go-тесты с `-count=1`, без кэша результата.

Предыдущий успешный Codecheck `c7a301f` этот тест прошёл. Падение проявилось на следующем полном прогоне, не в коммите `886a6d6`.

## Почему не поймал pre-push

`886a6d6` менял только `apps/web/src/widgets/secrets/VaultCard.tsx`. Локальный pre-push сравнивает push с `origin/main`. Если на remote уже был `c7ba8a7`, план выбирал веб, браузер и Worker и не запускал Go-тесты.

GitHub сравнил `main` с кандидатом: предыдущий push `c7ba8a7` Codecheck не прошёл, тег остался на `c7a301f`. Задание `changes` напечатало полный прогон `c7a301f..886a6d6` и снова запустило API.

Даже локальный `go test -race` мог пройти: блокировка короткая и зависит от нагрузки.

## Чем закончилось

`73cf2a4` повторяет миграцию после `SQLITE_BUSY`, если откат транзакции удался, до трёх попыток. Codecheck [51748659999](https://github.com/Ruminat/my-universe/actions/runs/51748659999) прошёл, production выложился, кандидат стал `73cf2a4`.
