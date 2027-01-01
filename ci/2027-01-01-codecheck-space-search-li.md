# Codecheck: поиск Space нашёл два `li` с одним текстом

Коммит: `292acf5` (`Record the pre-push Android failure caused by a missing JAVA_HOME`). Прогон: [Codecheck 53173131561](https://github.com/Ruminat/universe/actions/runs/53173131561), задание `browser (3)`.

## Симптом

Шард `browser (3)` упал на `tests/browser/space-page-deep-search.spec.ts`:

```
Search jump on the same Space page reopens a collapsed card
Error: strict mode violation: locator('li').filter({ hasText: 'Пункт альфа' }) resolved to 2 elements:
  1) <li role="option" id="search-r0" ...>
  2) <li>Пункт альфа</li>
```

Остальные задания прогона прошли. Deploy Production не запускался.

## Причина

После клика по результату тест сразу ищет пункт через `page.locator('li', { hasText: 'Пункт альфа' })`. На том же экране ещё висит выдача поиска, где результат тоже `li`. Локально диалог успевал закрыться до проверки, на раннере GitHub оба элемента оставались в DOM.

## Почему предыдущая проверка этого не увидела

Локальный `pre-push` и целевой Playwright-прогон шли на этой машине, где диалог закрывался быстрее. Шард CI поймал гонку между закрытием поиска и проверкой пункта на странице.

## Итог

Запись сделана после падения GitHub Codecheck. Тег `universe-production-candidate` не сдвинулся.
