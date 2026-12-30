# Выкладка не дождалась production API

Статус: закрыта

## Что упало

- `b2c397f`, Deploy Production [46186333303](https://github.com/Ruminat/my-universe/actions/runs/46186333303), 2026-11-28. Codecheck [46185640471](https://github.com/Ruminat/my-universe/actions/runs/46185640471) прошёл.
- `08cb37c`, Deploy Production [46258703038](https://github.com/Ruminat/my-universe/actions/runs/46258703038), 2026-11-29. Codecheck [46257899331](https://github.com/Ruminat/my-universe/actions/runs/46257899331) прошёл.
- Оба раза GitHub ждал production API, получал HTTP 503 и останавливался: `Timed out waiting for the production API. Check universe-release.service.`

## Почему

Codecheck проверяет репозиторий на раннере GitHub. Готовность VPS он не видит. Выкладка ждёт, пока `universe-release` поднимет API отмеченного коммита. Пока API отвечал 503, ждать было нечего, и workflow закончился по таймауту.

## Почему не поймал pre-push

Локальный hook и Codecheck не ходят на production и не читают `universe-release.service`. Зелёный push и зелёный Codecheck здесь ничего не говорят о живом API.

## Чем закончилось

Повторные выкладки следующих коммитов прошли. Если снова будет 503, смотри службу релиза на VPS, а не браузерные тесты.
