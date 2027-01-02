# Падения CI

Здесь фиксируются причины падений локального `pre-push`, GitHub Codecheck и Deploy Production, чтобы при следующем похожем сбое агент видел не только текущий лог, но и прошлые гонки или пробелы в проверках.

Перед починкой прочитай этот файл, [различия локальной проверки и GitHub](local-vs-github.md) и записи о прошлых падениях ниже.

## Как читать прогон

Тег `universe-production-candidate` в GitHub отмечает последний коммит `main`, прошедший Codecheck; локальный тег может отставать (`git ls-remote origin refs/tags/universe-production-candidate`).

`gh run view --log` часто бывает пустым. Лог конкретного задания:

```sh
gh run view <run-id> --json jobs --jq '.jobs[] | [.name, .conclusion, .databaseId] | @tsv'
gh api repos/Ruminat/universe/actions/jobs/<job-id>/logs
```

Упавший Playwright сохраняет артефакт `browser-test-results-<шард>` на 7 дней.

## Как записывать новое падение

Создавай один файл на причину с именем `ГГГГ-ММ-ДД-кратко.md` и добавляй ссылку в раздел «Записи»: коммит, прогон или вывод `pre-push`, симптом, настоящая причина, почему предыдущая проверка этого не поймала и чем закончилось. Отменённый прогон падением не считается (но он тоже не двигает `universe-production-candidate`). Закрытые записи публичного репозитория сохраняй.

## Записи

- [2027-01-02 · Codecheck: браузерные тесты нажали стрелку до фокуса на карточке](2027-01-02-flashcards-keyboard-focus.md)
- [2027-01-02 · Codecheck: клавиатурный тест отправил пакет оценок](2027-01-02-flashcards-keyboard-batch.md)
- [2027-01-01 · pre-push Android без JAVA_HOME](2027-01-01-pre-push-android-java-home.md)
- [2027-01-01 · Codecheck: поиск Space нашёл два `li`](2027-01-01-codecheck-space-search-li.md)
