# Pre-push: Android остановился без JAVA_HOME

Коммит: `2cd63c9` (`Keep new tasks in the private tracker and record the offline cache work`), вместе с `b44553e`, `aaf0613` и `2895e7b`. Push в `origin/main` не прошёл.

## Симптом

Локальный `pre-push` прогнал Web, API, UI, браузер и Worker. На шаге Android команда `npm run codecheck:android` сразу завершилась:

```
ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.
```

`[codecheck] Android failed after 0s.` Hook отклонил push.

## Причина

В текущем репозитории нет `ignored/push-tools` и `ignored/android-tools`. [scripts/android-env.sh](../scripts/android-env.sh) подставляет `JAVA_HOME` только из этих каталогов. Системного `java` в `PATH` нет. JDK 21 и Android SDK лежат в `/home/ruminat/old-universe/ignored/push-tools`, куда новый checkout не смотрит.

## Почему предыдущая проверка этого не увидела

Целевые проверки перед сдачей задач гоняли typecheck, lint, unit-тесты веба и Playwright. `codecheck:android` в тот прогон не входил. Pre-push выбирает Android, потому что в диапазоне есть серверные изменения и неразмеченные пути `deploy/*`.

## Итог

После записи JDK снова подключили из локальных инструментов, повторный pre-push прошёл, `main` ушёл на GitHub.
