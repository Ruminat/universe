# Pre-push упал на TestConcurrentMigrate с SQLITE_BUSY

Статус: открыта (исправление проверяется)

## Что упало

- Коммит `8e7eaea`, локальный `git push origin main` (pre-push), 2026-12-29.
- Шаг `Go tests`: `TestConcurrentMigrate` в `apps/api/internal/storage/migrate_test.go:303` завершился с `database is locked (5) (SQLITE_BUSY)` за 7.64s.

## Почему

Похоже на [прошлое падение](2026-12-25-concurrent-migrate-busy.md): в `Migrate` стояло всего 3 попытки повтора с паузой 25 мс, а ошибка `SQLITE_BUSY` проверялась только внутри `migrateCurrentSchema` (не на `BeginTx`). С ростом числа миграций и под `-race` при параллельной работе тестов две горутины на одной SQLite-базе успевают исчерпать 3 попытки (или получить `SQLITE_BUSY` при обновлении блокировки с чтения на запись без ожидания `busy_timeout`).

## Почему не поймала предыдущая проверка

До коммита запускался целевой Go-тест `TestVaultAppearance` без `-race` и без параллельного прогона `internal/storage`.

## Чем закончилось

В `apps/api/internal/storage/migrate.go` увеличено число попыток до 10 с нарастающей паузой (`50ms * attempt`) и обработкой `SQLITE_BUSY` до этапа `Commit`. Проверяется повторным push.
