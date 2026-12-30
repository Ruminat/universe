# GitHub не поставил пакет Android SDK tools

Статус: закрыта

## Что упало

- Коммит `a9c7fb6`, Codecheck [43769323857](https://github.com/Ruminat/my-universe/actions/runs/43769323857), 2026-11-15.
- Задание `android`: `sdkmanager tools platform-tools`, затем `sdkmanager tools`.
- `Warning: Failed to find package 'tools'`. Задание `web-api` прошло.

## Почему

Workflow ставил устаревший пакет `tools` через `android-actions/setup-android`. На образе раннера этого пакета уже не было. Локальная Android-сборка от этого не зависела: SDK там свой.

## Почему не поймал pre-push

Локальный hook собирал Android уже установленным SDK. Шаг установки пакетов на чистом раннере GitHub он не повторяет.

## Чем закончилось

`9d85131` поправил установку SDK, Codecheck прошёл. `a0bb289` убрал Android из GitHub Codecheck: JVM-тесты, lint и debug-сборка остались только в локальном hook. Повторно чинить Android в GitHub CI не нужно, пока его туда снова не вернут.
