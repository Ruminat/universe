# Композитные страницы, богатые виджеты и Travel по годам

Статус: в работе

- Группировать поездки на странице Travel по годам и сделать их визуально различимыми с помощью цветов и иконок (веб, API/индекс, Android).
- Вернуть отображение богатых компонентов (`Travel`, `Phrasebook`, `Medicine`, `Documents`, `Billing`, `Catalog`, `Politics`, `Naming`) на Space-страницах через единый реестр.
- Перевести страницы на композитные блоки (`blocks`: `widget`, `markdown`, `group`) с точечными MCP-инструментами (`list_widgets`, `upsert_page_block`, `delete_page_block`, `reorder_page_blocks`) и обратной совместимостью со старым Markdown.

Реализованы этапы 1–4: поля `color`/`icon` у поездок + миграция `content_index/005.sql`, `blocks_json` в `space_pages/002.sql`, маршруты и MCP-инструменты блоков, реестр виджетов и рендер `blocks` в `SpacePage.tsx`, а также синхронизация цветов и иконок поездок на Android. Тесты пока не запускались по просьбе пользователя.
