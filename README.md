# Universe

Личный дашборд для документов, поездок, здоровья и заметок. Веб работает на Astro и React, API написан на Go, Android-приложение — на Kotlin и Jetpack Compose.

Вход по коду из письма. [Открыть Universe](https://universe.shrek-labs.dev/) · [Войти](https://universe.shrek-labs.dev/login) · [Скачать APK](https://universe.shrek-labs.dev/download/android.apk)

Код доступен по лицензии [PolyForm Noncommercial 1.0.0](LICENSE) для некоммерческого использования, изменений и распространения.

## Локальный запуск

```sh
mise trust
mise install
npm ci
```

После установки зависимостей достаточно одной команды:

```sh
npm run dev
```

Откройте [локальную страницу входа](http://localhost:4321/login) и введите `admin@universe.com`. Локальный веб сразу создаст сеанс тестового администратора. Команда поднимает веб и Go API с синтетическими данными, двумя примерами подключений Codex и колодами Flashcards. `Ctrl+C` останавливает оба сервера. При следующем запуске создаётся новая тестовая база.

Для запуска только фронтенда используйте `npm run dev:web`. По умолчанию веб проксирует API на `http://127.0.0.1:8090`. Для другого адреса задайте `UNIVERSE_API_URL`. Для входа через Secure cookie укажите в `UNIVERSE_WEB_TLS` путь к паре `.crt` и `.key` без расширения и задайте соответствующий `UNIVERSE_AUTH_ORIGIN`. [Настройка API и входа](docs/api.md)

Секреты в тестовой базе доступны как карточки с ПИН или с ключом устройства. Команда `npm run dev` сама настраивает временный серверный ключ. При запуске API с собственной SQLite укажите в `UNIVERSE_CARDS_KEY_FILE` путь к ключу этой базы. [Порядок переноса и проверка на копии базы](docs/api.md#переход-на-карточки-секретов).

Чтобы запустить браузерные сценарии на локальных HTTPS и SQLite с синтетическими данными, выполните команды ниже.

```sh
npm run playwright:install
npm run test:browser
```

Для Android выполните `npm run android:setup`, затем `npm run android:run`. Проект Android Studio находится в `apps/android`.

## Проверки и релизы

Codecheck запускается без настроек выкладки. Для включения staging или production настройте соответствующие GitHub Environments и задайте репозиторную переменную `UNIVERSE_STAGING_DEPLOY_ENABLED` или `UNIVERSE_PRODUCTION_DEPLOY_ENABLED` со значением `true`.

- Husky перед пушем запускает `node scripts/codecheck.mjs --pre-push` для диапазона отправляемых коммитов. GitHub Actions на своих раннерах проверяет веб, API, production-скрипты и Worker, запускает UI и браузерные сценарии. Android — одна локальная часть Codecheck с JVM-тестами, lint и сборкой debug. Проверка на эмуляторе запускается отдельно командой `npm run test:android:ui`. [Различия pre-push и GitHub](ci/local-vs-github.md)
- `npm run test:web` проверяет логику и статическую разметку в Vitest. `npm run codecheck:ui` запускает `tests/ui/` на стенде Astro со штатными компонентами и синтетическими данными. Запросы к `/api`, `/api/*` и `/login.js` прерываются и приводят к падению теста. `npm run codecheck:browser` проверяет интеграцию собранного веба в `tests/browser/` с Go API, локальным staging Worker и временной SQLite.
- Для обеих групп Playwright нужен Chromium (`npm run playwright:install`). На Linux системные зависимости Chromium можно поставить через `npm run playwright:install -- --with-deps`. Для прогона через staging Worker нужен nginx. Перед отдельным запуском `npm run codecheck:browser` соберите сайт командой `npm run build:web`. При падении в GitHub Actions ищите артефакты `ui-test-results` и `browser-test-results-<шард>` в прогоне Codecheck.
- Отправляйте коммиты из чистого рабочего дерева. Перед проверками и после них hook сверяет каждую отправляемую ревизию с `HEAD` и проверяет `git status`, включая индекс и новые файлы вне правил игнорирования. Если есть изменения, закоммитьте их или временно отложите вместе с новыми файлами через `git stash push -u`. Ветки и теги на одном коммите можно отправить вместе. Ветки с разными вершинами отправляйте отдельно из соответствующих рабочих деревьев. При удалении ссылок без отправки коммитов чистое дерево не требуется. Режим `UNIVERSE_CODECHECK_FULL=1` сохраняет эти проверки.
- Для выборочных проверок pre-push и CI используют один граф в `scripts/codecheck-plan.mjs`. Он выбирает проверки изменённых модулей и всех их прямых и транзитивных потребителей. `npm run test:codecheck` проверяет правила выбора. Правка веба выбирает веб, Worker и обе группы Playwright. Правка файлов стенда в `apps/web/` выбирает веб и UI. Общие файлы входа (`apps/api/login/`) затрагивают API и веб.
- При правке Go Codecheck запускает `go vet` и race-тесты для затронутых пакетов и их потребителей, включая зависимости из тестовых импортов. Также запускается браузерная интеграция. Например, правка только корневого пакета `apps/api` выбирает его race-тесты. Race-тесты `internal/storage` выбираются при изменении самого пакета или его зависимостей. `npm run test:go` проверяет весь Go-модуль. Codecheck тоже проверяет весь модуль, если выбор затронутых пакетов ненадёжен.
- Изменение серверных исходников и входов сборки API выбирает API, веб, браузерную интеграцию и локальные проверки Android. Правка только `docs/api.md` запускает общие проверки. Android также выбирается при изменении веб-входов его сборки и тестов (`apps/web/package.json`, `apps/web/src/layouts/palette.css` и `apps/web/src/lib/vault.ts`).
- Production-тесты, тесты карты и Prettier идут всегда. `package.json`, `package-lock.json`, `mise.toml`, настройки Codecheck в `.github/`, `.husky/`, локальный раннер и карта проверок, а также любой путь вне карты запускают всё. Полный набор также запускается при новой ветке, force-push или rebase уже отправленных коммитов, при неполных данных события push в CI и ошибке определения изменений. Если hook не может определить отправляемую ревизию, он останавливает push. В GitHub `main` сравнивается с тегом `universe-production-candidate` — последним коммитом `main`, прошедшим Codecheck, поэтому изменения из отменённого или упавшего прогона проверяются в следующем. Другие ветки сравниваются с `main`, pull request — с базой. Ручные и вызванные из staging прогоны полные.
- Полная проверка: `npm run codecheck` (без аргументов скрипт всегда проверяет всё) или `UNIVERSE_CODECHECK_FULL=1 git push`. Выборочно до пуша: `npm run codecheck:changed` (изменения относительно upstream). Посмотреть выбор без запуска: `node scripts/codecheck.mjs --since origin/main --plan`.
- Prettier проверяет только файлы, содержимое которых изменилось с прошлой успешной проверки (`node_modules/.cache/prettier`, ключ включает lockfile и версию Node). golangci-lint, сборка Go и Gradle используют собственные кэши по содержимому. В CI кэшируются npm, Go-модули и `GOCACHE`, golangci-lint, Chromium и кэш Prettier. Go-кэши и кэш Prettier записываются только на push в `main`. npm и Chromium используют область кэша GitHub Actions для текущего ref. В CI `go test` выполняется с `-count=1`, а браузерные сценарии разделены на 3 параллельных шарда. В режиме проверки Playwright запрещён `test.only`.
- Причины прошлых падений pre-push, GitHub Codecheck и Deploy Production лежат в `ci/`. Перед починкой CI прочитай `ci/README.md`.
- После проверок `main` VPS либо подтверждает готовность работающего backend, либо проверяет бэкап и обновляет Go API, MCP и схемы обеих Turso. Затем GitHub публикует веб в Cloudflare. Версии Web и API видны в `X-Universe-Release` у главной страницы и `X-Universe-API-Release` у `/api/health` и при переиспользовании backend могут различаться. [Деплой и восстановление](deploy/production/README.md)
- Для staging и APK действуют отдельные процедуры. [Staging](deploy/staging/README.md) · [Проверка Android и выпуск APK](docs/android.md)

## Документация

- [API v1, вход и токены агентов](docs/api.md)
- [SQLite, Turso, миграции и восстановление снимка](docs/storage.md)
- [Вход Codex в Universe через браузер](deploy/staging/MCP.md#вход-в-codex-через-браузер) · [Настройка MCP для Claude Code](deploy/staging/MCP.md)
- [Архитектура аккаунтов](docs/multi-user-architecture.md)
- [Команды npm](package.json) · [Устройство проекта и правила](AGENTS.md)
