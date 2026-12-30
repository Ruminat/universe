# 2026-12-28: pre-push упал на Android без `JAVA_HOME`

- Коммит: `af8befe58bab19f257ef901dc738aa0c5ca0e4c5`
- Вывод pre-push: `ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.` на шаге `[codecheck] Android: npm run codecheck:android`.

## Симптом

При `git push origin main` локальный pre-push прошёл общие проверки, веб, Go, UI, 215 браузерных тестов и Worker, но остановился на шаге `Android` через 0 с с ошибкой отсутствия `JAVA_HOME` и `java` в `PATH`.

## Причина

На этой WSL-машине JDK и Android SDK лежат в `ignored/push-tools/jdk` и `ignored/push-tools/android-sdk`, а `scripts/android-env.sh` автоматически проверяет только `ignored/android-tools/jdk/Contents/Home` и `ignored/android-tools/sdk` (плюс `~/Android/Sdk`). Без явных переменных `JAVA_HOME` и `ANDROID_HOME` Gradle не находит JDK.

## Почему предыдущая проверка этого не увидела

До push запускались целевые проверки Go, веба и Playwright без шага `npm run codecheck:android`.

## Итог

С `JAVA_HOME=/home/ruminat/universe/ignored/push-tools/jdk` и `ANDROID_HOME=/home/ruminat/universe/ignored/push-tools/android-sdk` локальный `npm run codecheck:android` прошёл успешно за 20 с. Повторный `git push origin main` запущен с этими переменными.

Повтор на `826889e` (2026-12-28): добавлено автоопределение `ignored/push-tools/jdk` и `ignored/push-tools/android-sdk` в `scripts/android-env.sh`, чтобы `pre-push` больше не требовал ручной установки переменных на WSL.
