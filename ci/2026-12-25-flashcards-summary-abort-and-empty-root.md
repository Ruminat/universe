# Отмена content-summary на /flashcards/ и старый заголовок пустой главной

Статус: открыта

## Что упало

- Коммит `8440f99`, локальный `pre-push` (`npm run codecheck:browser` на staging Worker), 2026-12-25.
- `tests/browser/flashcards.spec.ts:73` «Flashcards opens by direct URL and starts empty»: в мобильном меню вместо ссылки `Flashcards` отображалось «Страниц пока нет».
- `tests/browser/flashcards.spec.ts:141` «The deck list aligns with the page heading after section navigation»: после `page.reload()` на `/flashcards/` в шапке не было ссылки `General` (таймаут 45s).
- `tests/browser/mobile.spec.ts:441` «Старая вкладка сохраняет очередь своего аккаунта при смене cookie»: на пустом аккаунте ожидался заголовок «В архиве пока пусто», но открылся «Страниц пока нет».

## Почему

1. В `apps/web/src/views/runtime.tsx` на странице `/flashcards/` фоновый запрос `currentContentSummary(signal)` получал `signal` из `createContentLoader`. Как только `readFlashcardStudy` завершался, `content-loading.ts` переходил в состояние `ready` и вызывал `state.controller.abort()`. Это отменяло ещё не завершившийся запрос `/api/v1/content-summary`, поэтому меню навигации оставалось пустым.
2. В коммите `94162ca` пустое пространство на `/` стало показывать `SpaceOverview` с заголовком «Страниц пока нет» вместо прежней заглушки General «В архиве пока пусто», но сценарий в `tests/browser/mobile.spec.ts` не обновили.

## Почему не поймала предыдущая проверка

Перед коммитом `94162ca` `tests/browser/flashcards.spec.ts` прогоняли против несобранного dev-сервера Astro, где динамический импорт `./Flashcards` шёл медленнее и `currentContentSummary` успевал завершиться раньше `readFlashcardStudy`. На собранном staging Worker бандл загружается быстро, и гонка стабильно воспроизвелась. Сценарий `tests/browser/mobile.spec.ts` в том целевом прогоне не запускался.

## Чем закончилось

В `apps/web/src/views/runtime.tsx` для фонового `currentContentSummary` на `/flashcards/` передан `AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)])`, чтобы завершение `readFlashcardStudy` не отменяло загрузку меню. В `tests/browser/mobile.spec.ts` обновлён ожидаемый заголовок пустой главной на «Страниц пока нет». Ждём прохождения `pre-push` и GitHub Codecheck.
