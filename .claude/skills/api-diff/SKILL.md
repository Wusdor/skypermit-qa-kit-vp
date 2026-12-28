---
name: api-diff
description: Сравнить две версии API-контракта и показать, какие тест-кейсы обновить.
argument-hint: "<from> <to> — v1, v2, v3, docs, baseline"
disable-model-invocation: true
allowed-tools: Bash(node scripts/api-diff.mjs *), Read, Agent(contract-change-explainer)
---

Версии: `$ARGUMENTS`. Нужны ровно две. Если их нет — спроси и остановись.

1. Запусти `node scripts/api-diff.mjs <from> <to>` одной командой, без `cd` и цепочек.
2. Код выхода не 0 — покажи ошибку и остановись. Это не «изменений нет».
3. «змін немає» — выведи эту строку и остановись, субагента не запускай.
4. Иначе запусти субагента `contract-change-explainer`, передай ему только путь к JSON из вывода скрипта
   и дождись ответа.
5. Покажи: таблицу изменений из вывода скрипта без правок → объяснение субагента → раздел «Текст
   изменился» только для строк без «связано с».

Кейсы, `docs/`, `contracts/` и `snapshots/` не меняй. Не коммить. `CHANGES.md` не открывай.
