---
name: commit-push
description: Сделать commit и push в Universe, дождаться Codecheck и выкладки на прод. Если упал pre-push или CI в GitHub, записать причину в ci/. Use when the user asks to commit and push, commit & push, запушить main или довести изменения до прода.
---

# Commit, push и проверка CI

Когда пользователь просит commit & push, сделай коммит и отправь его. Push сам по себе задачу не закрывает: дождись, пока GitHub Codecheck пройдёт и Deploy Production выложит этот коммит.

## Коммит и push

Следуй правилам коммита и чистого рабочего дерева из [AGENTS.md](../../../AGENTS.md). Отправляй `main` из этого дерева.

## После push

Дождись прогона Codecheck для отправленного SHA, затем Deploy Production. Как читать прогон и логи, написано в [ci/README.md](../../../ci/README.md). Не сообщай, что изменения на проде, пока Deploy Production не завершился успешно для этого SHA.

## Если проверка упала

Если hook pre-push остановил push или упал Codecheck либо Deploy Production, запиши причину в `ci/` по правилам [ci/README.md](../../../ci/README.md). Укажи симптом, настоящую причину и почему предыдущая проверка этого не увидела. Затем сообщи пользователю. Пока запись не сделана и прод не подтверждён, не считай задачу выполненной.
