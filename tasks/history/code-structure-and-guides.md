# Упорядочить структуру кода и добавить гайды по декомпозиции

Статус: закрыта

В проекте накопились крупные файлы по 500–2700+ строк без чёткой декомпозиции и единых принципов устройства модулей и компонентов. Нужно привести структуру кода к небольшим самодостаточным модулям и компонентам, а также зафиксировать гайды, чтобы новые изменения не раздували файлы дальше.

## Что сделать

- Провести инвентаризацию крупных файлов и проблемных мест во всех частях репозитория (`apps/web`, `apps/api`, `apps/android`, `tests/browser`). На момент создания задачи среди файлов 500+ строк есть:
  - Web: `apps/web/src/views/runtime.tsx` (1464), `apps/web/src/views/Flashcards.tsx` (1389), `apps/web/src/widgets/secrets/Secrets.tsx` (1165), `apps/web/src/widgets/secrets/SecretDialog.tsx` (843), `apps/web/src/lib/content-cache.ts` (776), `apps/web/src/widgets/secrets/GroupEditor.tsx` (714), `apps/web/src/lib/content-cache.test.ts` (605), `apps/web/src/widgets/secrets/Cards.tsx` (600).
  - API: `apps/api/universe_api_test.go` (1042), `apps/api/login/account.js` (810), `apps/api/internal/storage/turso_test.go` (618), `apps/api/reader_tree.go` (540), `apps/api/universe_routes.go` (524), `apps/api/content_edits.go` (512).
  - Android: `apps/android/app/src/main/java/ru/shreklabs/universe/vault/VaultModel.kt` (903), `apps/android/app/src/main/java/ru/shreklabs/universe/ui/VaultUi.kt` (876), `apps/android/app/src/main/java/ru/shreklabs/universe/ui/Components.kt` (574).
  - E2E-тесты: `tests/browser/content-loading.spec.ts` (2723), `tests/browser/login.spec.ts` (1610), `tests/browser/mobile.spec.ts` (1065), `tests/browser/private-cards.spec.ts` (895), `tests/browser/staging.spec.ts` (628), `tests/browser/flashcards.spec.ts` (615), `tests/browser/phrasebook-reading.spec.ts` (561).
- Определить и согласовать целевую структуру каталогов, границы ответственности, принципы выделения небольших self-contained модулей/компонентов и ориентиры по размеру файлов для Web, API, Android и тестов.
- Написать гайды по структуре и декомпозиции и связать их с существующей документацией и инструкциями для агентов (`AGENTS.md`, `CLAUDE.md`, `docs/`). Выяснить, нужно ли добавлять автоматические проверки или правила линтинга на размер/структуру файлов (с учётом задачи [strict-agent-environment.md](../strict-agent-environment.md)). _(Решение пользователя от 24.12.2026: автопроверки и правила линтинга пока не добавлять.)_
- Дождаться отдельных инструкций от пользователя по субагентам и учесть их при планировании и выполнении рефакторинга.
- По согласованному плану декомпозировать крупные файлы и разнести код по понятным модулям без изменения внешнего поведения. При большом объёме разбить выполнение на отдельные этапы или подзадачи по областям.

## Группы Web

Крупные файлы Web режутся по связности, чтобы параллельные правки не пересекались.

1. Независимые экраны: `Flashcards.tsx`, `SecretDialog.tsx`, `GroupEditor.tsx`, `Search.astro`.
2. Оболочка секретов: `Secrets.tsx`, `Cards.tsx`, `secrets.css`.
3. Общая загрузка страниц: `content-cache.ts`, `content-cache.test.ts`, `runtime.tsx`, `Base.astro`, `Flashcards.css`.

Первая группа отдана субагентам Cursor Auto, по одному файлу.

Ход работы: исходные файлы первой группы стали короче 300 строк. `FlashcardStudySession.ts` остался на 584 строках: состояние занятия держит общие `ref` и очередь (по решению пользователя пока не трогаем). Прошли `typecheck`, `lint:web`, 78 веб-тестов и 55 браузерных сценариев карточек, секретов, поиска и мобильной навигации. Группа 2 декомпозирована. Состояние, формы, транспорт и стили сейфа вынесены в отдельные модули, объединённая версия прошла целевые браузерные проверки. Группа 3 декомпозирована: `runtime.tsx` (1608 → 143), `Base.astro` (1365 → 122), `Flashcards.css` (1059 → 7), `content-cache.ts` (838 → 303), `content-cache.test.ts` (605 → 207 + 2 тестовых файла и фикстура); прошли `format:check`, `typecheck`, `lint:web`, `test:web`, `build:web`, проверка палитры Android и 111 браузерных сценариев Playwright. По итогам ревью Astra исправлены очистка `views`/`phrasebookCache` по `SESSION_ENDED` и `pagehide` на всех маршрутах, обработка ошибки fallback-рендера на `/` без потери `Retry-After`, лишние экспорты и общая фикстура `content-cache-test-fixture.ts`. Область Web закрыта. Декомпозированы все 7 крупных файлов API: `universe_api_test.go` (1044 → 138 + 5 тестовых файлов), `login/account.js` (935 → 8 + 5 модулей `account-*.js`, маршруты зарегистрированы в `main.go`), `turso_test.go` (618 → 281 + 2 тестовых файла), `space_pages.go` (578 → 256 + `space_sections.go` и `space_navigation.go`), `reader_tree.go` (540 → 296 + 2 файла), `universe_routes.go` (533 → 229 + 3 файла), `content_edits.go` (512 → 171 + 3 файла); прошли `format:check:go`, `lint:go`, `go vet`, `go test -race ./...`, `build:api` и 31 браузерный сценарий `login.spec.ts`. Декомпозированы все 7 крупных E2E-файлов в `tests/browser/`: `content-loading.spec.ts` (2726 → 303 + 8 spec-файлов и фикстура), `login.spec.ts` (1606 → 326 + 4 spec-файла и фикстура), `mobile.spec.ts` (1130 → 288 + 3 spec-файла и фикстура), `private-cards.spec.ts` (902 → 438 + 2 spec-файла и фикстура), `flashcards.spec.ts` (672 → 254 + 3 spec-файла и фикстура), `staging.spec.ts` (629 → 166 + 2 spec-файла и фикстура), `phrasebook-reading.spec.ts` (561 → 270 + 1 spec-файл и фикстура); все файлы в `tests/browser/` стали короче 440 строк, прошли `typecheck:browser`, `format:check:prettier` и все 175 браузерных тестов Playwright (154 в обычном режиме + 21 в `UNIVERSE_TEST_STAGING=1`). Гайд `docs/code-quality.md` связан с `AGENTS.md` и `CLAUDE.md`. Декомпозированы все 4 крупных файла Android: `VaultModel.kt` (903 → 410 + 4 модуля `VaultTree`, `VaultSync`, `VaultStore`, `VaultDrafts`), `VaultUi.kt` (876 → 310 + 4 модуля `VaultGroupEditor`, `VaultDialogs`, `VaultSecretEditor`, `VaultNodes`), `Components.kt` (574 → 268 + `Glyphs` и `Fold`), `UniverseApp.kt` (499 → 267 + `AppDialogs` и `AppPageContent`); по итогам ревью Astra восстановлено обновление `data` при исключении в 3-way merge и гарантировано обнуление временного ключа в `changePin()` через `finally`; прошли `:app:testDebugUnitTest`, `:app:lintDebug` и `:app:assembleDebug`. Все области задачи завершены.

## Критерии приёмки

- В репозитории есть актуальные гайды по структуре кода, границам модулей и декомпозиции компонентов, на которые ссылаются инструкции для агентов.
- Учтены дополнительные инструкции пользователя по субагентам (после их добавления в задачу).
- Крупные файлы из согласованного объёма декомпозированы на небольшие самодостаточные модули и компоненты с понятной структурой и ответственностью.
- Штатные проверки затронутых областей (сборка, unit- и браузерные тесты) проходят без регрессий поведения.
