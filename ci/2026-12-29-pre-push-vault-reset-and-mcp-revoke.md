# Pre-push упал на браузерных тестах Vault и массового отзыва MCP

- **Коммит:** `2fa3cdb`
- **Этап:** локальный `pre-push` (`browser`, 3 из 51 тестов)

## Симптом

1. `tests/browser/mobile-vault.spec.ts:15` — после `window.dispatchEvent(new Event('online'))` пропал открытый диалог создания секрета с полем `Название`.
2. `tests/browser/mobile-vault.spec.ts:69` — `PUT /api/v1/cards/pin/...` вернул ошибку (`saved.ok() === false`) из-за незачищенного сейфа от предыдущего упавшего теста.
3. `tests/browser/login-admin.spec.ts:124` — кнопка «Отключить все подключения MCP» осталась видимой после мокового `DELETE /api/v1/oauth/connections`, который оставлял 2 гранта ChatGPT.

## Настоящая причина

1. В `section-page-mount.tsx` перенос `vault.startLoad(...)` выше проверки версии привёл к тому, что при обновлении сводки по событию `online` после создания первого сейфа на `/` вызывался `vault.startLoad(true)` поверх уже смонтированного `vaultLoad.fetching === false`. В `private-vault-host.tsx` это вызывало `reset()`, который размонтировал открытый `<Cards />` и уничтожал открытый диалог редактора секрета. Из-за падения теста его очистка не выполнялась, что каскадно ломало следующий тест `mobile-vault.spec.ts:69`.
2. В `2fa3cdb` `DELETE /api/v1/oauth/connections` и `account-settings.js` были переведены на отзыв всех MCP-подключений (включая `read:travel` и `read:universe`), а мок в `tests/browser/login-admin.spec.ts` всё ещё эмулировал старое поведение (отзыв только Codex).

## Почему предыдущая проверка этого не поймала

Локально перед коммитом прогонялись `typecheck`, `lint`, `format:check`, `test:web` и `go test`, но не запускался браузерный Playwright-набор (`codecheck:browser`), где проверяются живой DOM-жизненный цикл Vault при `online` и мок экрана настроек `/login`.

## Итог

- В `apps/web/src/views/private-vault-host.tsx` `startLoad()` больше не вызывает `reset()`, если `vaultRevealed === true`.
- В `tests/browser/login-admin.spec.ts` мок и сценарий обновлены под отзыв всех MCP-подключений (с отдельной проверкой одиночного отзыва и массового отзыва).
- Закрыто после повторного прогона `pre-push` и зелёного CI.
