# Universe staging

`universe-staging.shrek-labs.ru` — отдельный Worker Custom Domain. Cloudflare выдаёт edge TLS-сертификат и DNS-запись при привязке. Worker отдаёт оболочки Astro, обслуживает `/login` в оболочке сайта, пересылает `/login.js` и `/api/*` в Go и направляет ровно `/mcp` в отдельный процесс. `/internal/v1` и скачивание APK через Worker закрыты. Web и Android используют один HTTPS origin. Worker обращается к `universe-vps-staging.shrek-labs.ru` через Cloudflare по HTTPS. Публичный nginx направляет запрос в изолированный staging nginx на loopback для проверки origin-токена.

| Маршрут                  | Доступ и кэш                                                      |
| ------------------------ | ----------------------------------------------------------------- |
| HTML Astro               | Публичные оболочки, `no-store`, CSP с хешами встроенных скриптов  |
| `/_astro/*` из манифеста | Хешированные файлы, `immutable` на год                            |
| Manifest и иконки        | Публичные файлы, `no-store`                                       |
| Login и REST API         | Go проверяет cookie/Bearer и Origin, `no-store` от origin до edge |
| `/mcp`                   | Отдельный Bearer проверяет MCP-сервис, поток SSE, `no-store`      |

Неизвестные пути возвращают 404, пути страниц без завершающего слеша перенаправляются на канонический URL. Go определяет политики cookie и CSP страницы входа. Worker не передаёт cookie в MCP и origin-токен в Go. Для ошибок `invalid_request`, `invalid_scope` и `invalid_target` на маршруте OAuth Worker формирует новый редирект на зарегистрированный callback ChatGPT после сверки `state` и `iss`. Остальные редиректы с origin отклоняются. `workers.dev`, URL предварительных версий и выгрузка sourcemaps выключены. REST ограничен внешним лимитом 512 KiB, MCP — 1 MiB. Go сохраняет ограничения отдельных маршрутов. На staging origin действует общий лимит 20 HTTP-запросов в секунду с burst 40. MCP-соединение может ждать до 5 минут между чтениями с upstream. Сервис MCP должен независимо проверять токен, ревокацию, scopes и Origin. До его установки авторизуемый маршрут возвращает ошибку upstream.

Wrangler проверяет лимиты платформы, а сборка staging проверяет дерево assets, 20 000 файлов и 25 MiB на файл. Срабатывание Worker перед выдачей файла включает запрос в квоту Workers Free, 100 000 в сутки на аккаунт. HTML выдаётся с `no-store`. Открытая до смены версии вкладка может потребовать обновления, если запрашивает старый lazy chunk. [Лимиты Workers](https://developers.cloudflare.com/workers/platform/limits/) · [Версии и static assets](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)

## Подготовка отдельного origin

1. Для staging используйте отдельный Ubuntu-хост или согласованный изолированный стенд на VPS. Создайте системного пользователя `universe-staging`. Корень `/srv/universe-staging` принадлежит root. Пользователь API владеет каталогами `bin`, `uploads` и `data`. Установите `install-api.sh` как root-owned `/usr/local/libexec/install-universe-api-staging` с правами `0755`. Для SSH-пользователя разрешите только `sudo -n systemctl restart universe-api-staging.service` и `sudo -n systemctl stop universe-api-staging.service`. При включении автоматической выкладки используйте выделенный SSH-ключ и закрепите host key по проверенному отпечатку.
2. Положите Linux amd64 бинарник в `/srv/universe-staging/bin/universe-api`, а unit `universe-api-staging.service` в `/etc/systemd/system/`. Для новой базы создайте указанный в `UNIVERSE_CARDS_KEY_FILE` файл `secrets/vault.key` (32 случайных байта в hex, владелец `universe-staging`, права `0600`). В root-owned `secrets/auth.env` с правами `0600` задайте `UNIVERSE_AUTH_ORIGIN=https://universe-staging.shrek-labs.ru` и отдельный `UNIVERSE_AUTH_KEY`. На текущем стенде почта синтетическая. Установите `universe-api-staging-synthetic.conf` как drop-in `universe-api-staging.service.d/synthetic-only.conf`, чтобы ограничить сеть API loopback, и задайте `UNIVERSE_AUTH_EMAIL` и `UNIVERSE_AUTH_FROM` на домене `example.invalid` и фиктивный `RESEND_API_KEY`. Проверку получения настоящего письма проводите с отдельно согласованным тестовым ящиком и отдельными реквизитами. При первом запуске API создаёт SQLite в `data/`. Для проверок добавляйте только синтетические записи.
3. Сгенерируйте 32 случайных байта для origin-токена и храните их в URL-safe base64 без padding в Worker secret `ORIGIN_TOKEN` и в root-owned `0600` файле `/srv/universe-staging/secrets/nginx-origin-token.map`. Формат одной строки — `~^<token>$ 1;`. Установите `nginx-instance.conf` и `nginx.conf` в `/srv/universe-staging`, unit `universe-nginx-staging.service` в `/etc/systemd/system/`. У этого экземпляра отдельные PID-файл и временные каталоги. Unit проверяет конфигурацию перед запуском. Порты API, nginx и MCP слушают только `127.0.0.1:18092`, `:18091` и `:18093` соответственно. Проверьте listeners через `ss -ltn`.
4. Запустите API и изолированный nginx через `systemctl enable --now universe-api-staging universe-nginx-staging`. При использовании MCP включите также `universe-mcp-staging`.
5. Настройте DNS и сертификат, установите HTTPS-вход и проверьте его перед публикацией Worker. [Настройка origin на VPS](../origin/README.md)

## Публикация и проверки

CI строит Worker в dry-run без Cloudflare credentials. Два staging workflow запускаются вручную после появления файлов workflow на default branch и заново проверяют точный SHA через Codecheck. Для окружения `universe-web-staging` настройте `CF_STAGING_ACCOUNT_ID` как переменную и `CF_STAGING_WORKERS_TOKEN` как секрет. Используйте токен с разрешениями Worker и привязки Custom Domain в выделенном аккаунте или нужной зоне. Для `universe-api-staging` задайте `STAGING_SSH_HOST`, `STAGING_SSH_KEY` и `STAGING_SSH_KNOWN_HOSTS`. GitHub Actions не получает SQLite, HMAC, ключ Vault, токен соединения Worker → nginx.

Первую выкладку можно выполнить с локального проверенного SHA, пока workflow отсутствуют на default branch. Владельцу Cloudflare нужен действующий токен в окружении `CLOUDFLARE_API_TOKEN`. Сначала проверьте `npm run codecheck` и браузерные сценарии в рабочем checkout. Для публикации извлеките проверенный SHA через `git archive <sha>`, установите зависимости и соберите статику в полученном каталоге. Для старой ревизии, где данные ещё были в Git, исключите `apps/web/src/data` из архива. Убедитесь, что имя `universe-staging.shrek-labs.ru` свободно. Перед стартом поместите только `ORIGIN_TOKEN` в приватный временный JSON `$staging_secret_file` (0600). После деплоя удалите именно временный JSON. Последующие деплои используют уже сохранённый Worker secret.

```bash
npm ci
npm run build:web
node deploy/staging/prepare-assets.mjs
npm exec -- wrangler deploy --config deploy/staging/wrangler.jsonc \
  --no-autoconfig --no-upload-source-maps --secrets-file "$staging_secret_file"
bash deploy/staging/smoke.sh
```

Перед проверкой извне дождитесь активного edge TLS-сертификата для обоих имён в Cloudflare. Проверяйте сертификат обычным HTTPS без отключения валидации. Smoke проверяет CSP, noindex, редирект, 404, immutable и no-store, отказ при прямом запросе к origin и отсутствие CORS на запросе с чужим Origin. Дополнительно дважды откройте HTML после смены версии, проверьте актуальную версию, вход по одноразовому синтетическому коду из staging SQLite, выход в двух вкладках и 401 старой сессии. Когда доступен MCP сервер, проверьте 401 с отозванным Bearer и streaming с действующим токеном без записи заголовков или тела в лог. Локальный тест использует Chromium, Wrangler, nginx, синтетическую SQLite и MCP fixture. Режим `npm run test:browser` без флага по-прежнему использует Astro.

### Многопользовательский staging

Для проверки настоящей почты и Turso используйте отдельные базы Universe и MCP и отдельный Resend-ключ с правом отправки. Сохраните прежнюю SQLite и конфигурацию MCP для отката. Сервисы можно переключить через отдельные systemd drop-in с новыми путями к бинарникам и приватными `EnvironmentFile`. Для Universe в этом режиме задайте `-turso` вместо `-sqlite`, включите `UNIVERSE_AUTH_INVITES=1` и снимите loopback-only ограничение на исходящую сеть. Оставьте HTTP-порты на loopback. Для MCP используйте отдельные credentials и пустой `UNIVERSE_MCP_AGENT_TOKEN`.

На публичном HTTPS проверьте вход владельца по коду из Resend, приглашение второго адреса и вход приглашённого. У двух аккаунтов должны быть разные ID и собственные значения state для одного ключа. Запрос с cookie второго аккаунта и контекстом первого должен вернуть 401. Оба аккаунта должны уметь выдать отдельный MCP-токен и вызвать `tools/list`. Затем отзовите оба тестовых разрешения и проверьте, что выход приглашённого со всех устройств сохраняет сессию владельца.

Автоматизированная репетиция `TestTursoAccountRehearsal` выполняет с синтетической почтой те же проверки приглашения и проверяет чтение, запись, повтор и отзыв через MCP. Создайте две пустые Turso с префиксами имён `universe-rehearsal-` и `universe-mcp-rehearsal-`. Укажите для них переменные `UNIVERSE_REHEARSAL_DATABASE_URL`, `UNIVERSE_REHEARSAL_AUTH_TOKEN`, `UNIVERSE_MCP_REHEARSAL_DATABASE_URL` и `UNIVERSE_MCP_REHEARSAL_AUTH_TOKEN` в окружении процесса. Из `apps/api` запустите `UNIVERSE_TEST_TURSO_REHEARSAL=1 go test -count=1 -run '^TestTursoAccountRehearsal$' -v .`. Тест оставляет синтетические строки в базах и пропускается без флага.

## Откат staging

- До деплоя сохраните предыдущий Worker version ID из `npm exec -- wrangler deployments list --config deploy/staging/wrangler.jsonc`, состояние двух DNS-имён и статус edge-сертификатов. Откат web выполняется командой `npm exec -- wrangler rollback "$previous_version" --config deploy/staging/wrangler.jsonc --yes`. Проверьте, что прежняя версия использует актуальный origin secret, и повторите smoke. [Workers rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
- API deploy держит прежний бинарник `/srv/universe-staging/bin/universe-api.previous` и восстанавливает его при сбое readiness. При позднем сбое под тем же `flock` и с остановленным workflow установите прежний бинарник атомарной заменой и перезапустите только `universe-api-staging.service`. Откат бинарника применим к совместимой схеме. Там, где новая схема несовместима, сохраните текущую SQLite и восстановите staging из отдельного снимка. Проверьте `/api/health` и весь smoke.
- Для отката многопользовательского варианта снимите только его новые drop-in для API и MCP. Выполните `systemctl daemon-reload`, перезапустите оба staging-сервиса и верните предыдущую версию staging Worker. Прежние сервисы используют прежние базы. Сохраните обе новые базы с тестовыми данными для разбора.
- Если откатываемая версия использует прежний Tunnel, сначала запустите staging-коннектор и проверьте старый origin. [Порядок отката транспорта](../origin/README.md)
