# Свайп flashcards проверял оценку до запроса

Статус: открыта

## Что упало

- Коммит `ddca951`, Codecheck [51813215520](https://github.com/Ruminat/my-universe/actions/runs/51813215520), 2026-12-25.
- Задание `browser (2)`, сценарий `tests/browser/flashcards.spec.ts:278` «Touch swipes grade the answer and a failed request retries with the same key».
- На коммите GitHub строка 351 читала `requests[2].rating` и получила `TypeError: Cannot read properties of undefined (reading 'rating')`.
- Deploy Production [51813842256](https://github.com/Ruminat/my-universe/actions/runs/51813842256) пропущен.

## Почему

Последний свайп сразу показывает «Занятие завершено». Оценку на сервер отправляет очередь, экран её не ждёт. Тест видел заголовок конца занятия и сразу читал третий перехваченный запрос. На раннере запрос ещё не дошёл до `page.route`.

Первые две оценки тест уже ждал через `requests.length`. Третью читал без ожидания. Это гонка теста и очереди, не отказ самой оценки.

## Почему не поймал pre-push

Локальный push `ddca951` прошёл браузерные сценарии. Тот же сценарий на GitHub не успел. Повтор одного файла на спокойной машине эту гонку может не показать.

GitHub при этом выбрал полный прогон `73cf2a4..ddca951`: после успешного `73cf2a4` на `main` ушли ещё коммиты сейфа и flashcards, и кандидат сдвинулся только после зелёного Codecheck.

## Чем закончилось

Локальный `ca30ec0` ждёт `requests[2]?.rating` через `expect.poll`. На GitHub коммит не отправлен, `origin/main` остаётся на красном `ddca951`. Пока Codecheck этого исправления не прошёл, запись открыта.
