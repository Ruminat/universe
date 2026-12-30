# Падения CI

Здесь хранятся причины, по которым падали локальный pre-push, GitHub Codecheck и Deploy Production. Запись нужна агенту, который чинит CI: одного текущего лога мало, важно помнить, из-за чего проверка уже падала и почему предыдущий шаг этого не увидел.

Перед починкой прочитай этот файл, [чем локальная проверка отличается от GitHub](local-vs-github.md) и заметку о похожем прошлом падении.

## Сейчас

На 2026-12-26 `origin/main` — `3200082`. Codecheck [51905411846](https://github.com/Ruminat/my-universe/actions/runs/51905411846) прошёл `common`, `api`, `web`, `browser (1)` и `browser (3)`, но упал в `browser (2)` на гонке `tests/browser/flashcards.spec.ts:364` («A due card returns to the open study session»). Исправление готовится к отправке. Deploy Production для `3200082` пропущен.

Локальный тег `universe-production-candidate` может отставать от GitHub. Для сравнения с CI смотри `git ls-remote origin refs/tags/universe-production-candidate`.

## Как читать прогон

`gh run view --log` часто пустой. Лог задания:

```sh
gh run view <run-id> --json jobs --jq '.jobs[] | [.name, .conclusion, .databaseId] | @tsv'
gh api repos/Ruminat/my-universe/actions/jobs/<job-id>/logs
```

Упавший Playwright сохраняет артефакт `browser-test-results-<шард>` на 7 дней.

## Как записывать новое падение

Один файл на причину, имя `ГГГГ-ММ-ДД-кратко.md`. В нём: коммит, прогон или вывод pre-push, симптом, настоящая причина, почему предыдущая проверка этого не поймала, чем закончилось. Если причина ещё не ясна, так и напиши. Закрытую запись не удаляй: следующее похожее падение должно находиться по истории.

Отменённый прогон — не падение. Он тоже не двигает `universe-production-candidate`, поэтому следующий Codecheck на `main` снова проверяет всё с этого тега.

## Записи

- [2026-12-30, расхождение позиции после свайпа в публичном Codecheck](2026-12-30-public-codecheck-swipe-position.md)
- [2026-12-30, пакетная отправка оценок в первом публичном Codecheck](2026-12-30-public-first-codecheck.md)
- [2026-12-30, pre-push упал на TestMCPReadWriteReplayAndRevocation и TestHeaderIndexFollowsRecordsAndIsolatesAccounts](2026-12-30-pre-push-mcp-tools-count-and-trip-header.md)
- [2026-12-29, pre-push упал на TestConcurrentMigrate с SQLITE_BUSY](2026-12-29-pre-push-concurrent-migrate-busy.md)
- [2026-12-29, pre-push упал на браузерных тестах Vault и массового отзыва MCP](2026-12-29-pre-push-vault-reset-and-mcp-revoke.md)
- [2026-12-28, pre-push упал на Android без JAVA_HOME](2026-12-28-pre-push-java-home.md)
- [2026-12-26, возврат карточки по таймеру обгонял отправку оценки](2026-12-26-flashcards-due-card-race.md) — открыта, исправление проверяется
- [2026-12-25, отмена content-summary на /flashcards/ и заголовок пустой главной](2026-12-25-flashcards-summary-abort-and-empty-root.md) — открыта, исправление проверяется
- [2026-12-25, свайп flashcards и повтор оценки](2026-12-25-flashcards-swipe-retry.md) — открыта, исправление не на GitHub
- [2026-12-25, TestConcurrentMigrate и SQLITE_BUSY](2026-12-25-concurrent-migrate-busy.md)
- [2026-12-24, фокус после названия сейфа](2026-12-24-vault-settings-focus.md)
- [2026-12-01, перенос прежнего ключа Vault](2026-12-01-legacy-vault-migration.md)
- [2026-12-01, аудит своей страницы 404](2026-12-01-custom-404-audit.md)
- [2026-12-01, мобильные сценарии на staging](2026-12-01-mobile-staging.md)
- [2026-11-29, свёрнутость поездки](2026-11-29-travel-fold.md)
- [2026-11-28, production API отвечал 503](2026-11-28-production-api-503.md)
- [2026-11-18, Prettier на файлах Medicine](2026-11-18-prettier-medicine.md)
- [2026-11-15, установка Android SDK в GitHub](2026-11-15-android-sdk.md)
