# Android Universe

## Пакет и инварианты клиента

- Приложение использует пакет `dev.shreklabs.universe` (**Universe .dev**) и production-адрес `https://universe.shrek-labs.dev` (в debug-сборке для эмулятора — `http://10.0.2.2:8090`).
- В APK нет встроенных пользовательских данных: весь контент загружается через API после входа по коду из письма. Единственный общий с вебом вход сборки — палитра (`scripts/android-palette.mjs`).
- Токен сессии (`Bearer`), очередь состояния, зашифрованный кэш карточек секретов и локальные ключи защищены через Android Keystore и изолированы по серверу и сессии. Расшифрованные секреты и поисковый индекс живут только в памяти; при копировании секретов и ключей на Android 13+ буфер обмена помечается как конфиденциальный.

## Проверки

- `npm run codecheck:android` — JVM-тесты, Android Lint и сборка `assembleDebug`.
- `npm run android:setup` и `npm run test:android:ui` — установка компонентов SDK/AVD и прогон инструментальных тестов интерфейса и Keystore на эмуляторе с синтетическим сервером.

## Подпись и публикация

1. Положите `universe-dev-release.p12` и `store-password.txt` в `ignored/android-signing/` (храните закрытую резервную копию вне репозитория) и выполните `npm run android:release`. Скрипт проверит пакет, выравнивание и подпись и создаст APK с `.sha256` в `ignored/releases/`.
2. Загрузите APK и `.sha256` в `/srv/universe/releases/` на VPS, проверьте `sha256sum -c <file>.sha256` и атомарно переключите симлинк `android.apk`:

   ```sh
   ln -sfnT universe-<ver>-release.apk android.apk.next
   mv -Tf android.apk.next android.apk
   ```

3. Раздачу `/download/android.apk` на production ingress обслуживает сниппет `deploy/production/android-download.conf` (`/etc/nginx/snippets/universe-android-download.conf`); на staging маршрут отвечает `404`.
4. После выкладки проверьте `GET`/`HEAD` на `https://universe.shrek-labs.dev/download/android.apk`, тип `application/vnd.android.package-archive`, SHA-256 и `apksigner verify --print-certs`.
