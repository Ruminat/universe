# Неотформатированные файлы Medicine дошли до GitHub

Статус: закрыта

## Что упало

- `06d000f`, Codecheck [44179227729](https://github.com/Ruminat/my-universe/actions/runs/44179227729), 2026-11-17. Prettier: `apps/web/src/widgets/medicine/Meds.astro`.
- `b0d797f`, Codecheck [44336787381](https://github.com/Ruminat/my-universe/actions/runs/44336787381), 2026-11-18.
- `3116a3d`, Codecheck [44336988465](https://github.com/Ruminat/my-universe/actions/runs/44336988465), 2026-11-18.
- В двух последних прогонах Prettier назвал шесть файлов: `medicine.json`, `medicine.astro`, `Meds.astro`, `Sources.astro`, `Teeth.astro`, `Timeline.astro`.

## Почему

Файлы Medicine не совпадали с Prettier. GitHub тогда запускал полный `codecheck:web-api`, внутри которого был `prettier --check .`.

## Почему не поймал pre-push

С `a3c3f3f` (2026-11-14) hook уже вызывал `npm run codecheck`, и в `format:check` входил тот же `prettier --check .`. Такой push не должен был пройти локальную проверку. Коммиты всё же оказались на GitHub, значит hook на машине, с которой их отправили, эту проверку не остановил. Точный обход в истории не записан: нет хука, `HUSKY=0` или `--no-verify`.

Позже `ddca951` показал другой случай: локальный push сам остановился на Prettier в `Secrets.tsx`, файл отформатировали и только потом отправили.

## Чем закончилось

`68720b3` поправил форматирование виджетов, Codecheck прошёл. Для редизайна страницы отдельный workflow бота записал `ebd9e2c` «Format Medicine page with Prettier», затем `a1c36bf` этот временный workflow убрал.
