# Возврат карточки по таймеру обгонял отправку оценки

Статус: открыта

## Что упало

- Коммит `3200082`, Codecheck [51905411846](https://github.com/Ruminat/my-universe/actions/runs/51905411846), 2026-12-26.
- Задание `browser (2)` (ID `160478324235`), сценарий `tests/browser/flashcards.spec.ts:364` «A due card returns to the open study session».
- После `page.clock.fastForward(61_000)` заголовок `'Первый вопрос'` не появился за 5 секунд.
- Остальные части (`common`, `api`, `web`, `browser (1)`, `browser (3)`, включая все 31 тест `login.spec.ts`) прошли. Deploy Production пропущен.

## Почему

После клика «Не помню» экран сразу показывает «Занятие завершено», а запрос `POST /api/v1/flashcards/review` уходит асинхронно из outbox. Тест сразу выставлял `queue = [{ ...first, revision: 1, rememberSeconds: 600 }]` и прокручивал часы на 61 секунду, не дождавшись отправки `review`. На нагруженном раннере обработчик `page.route(review)` срабатывал позже и перезаписывал `queue = []`, из-за чего следующее чтение очереди после таймера получало пустой список.

## Почему не поймал pre-push

Локальный прогон всех 229 браузерных тестов на `3200082` прошёл целиком (`229 passed`): локально outbox успевал отправить `review` до перезаписи `queue`. В CI на более медленном шарде `browser (2)` гонка проявилась.

## Чем закончилось

В `tests/browser/flashcards.spec.ts` добавлено ожидание отправки `review` (`await expect.poll(() => reviewed).toBe(true)`) перед обновлением `queue` и вызовом `page.clock.fastForward(61_000)`. Отправляем на повторный прогон Codecheck и Deploy Production.
