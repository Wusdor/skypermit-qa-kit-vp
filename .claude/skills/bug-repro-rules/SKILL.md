---
name: bug-repro-rules
description: Формат runs/<KEY>/steps.json для баг-чекера SkyPermit и правила трёх вердиктов — reproduced, not_reproduced, needs_data. Нужен, когда описание бага превращают в шаги или разбирают вердикт.
user-invocable: false
---

# Три вердикта

| Вердикт | Когда | Доказательства |
|---|---|---|
| `reproduced` | шаги выполнены, `expect` не выполняется, `actual` выполняется | скриншот + trace |
| `not_reproduced` | шаги выполнены, `expect` выполняется, `actual` — нет | скриншот + trace |
| `needs_data` | шаги нельзя составить или пройти; условие `given` не выполнено; поведение не похоже ни на `expect`, ни на `actual` | причина: чего не хватает |

Вердикт ставит раннер, не модель. Упавший стенд или неудачный вход — не вердикт: баг остаётся в очереди.
Селектор, которого нет в приложении, — `needs_data`, а не `reproduced`.

# steps.json

```json
{
  "key": "ABC-1",
  "preconditions": ["своими словами, для человека"],
  "requires": { "session": "operator", "operator_level": "L1" },
  "steps": [
    { "do": "goto", "url": "/operator/pilots" },
    { "do": "fill", "testid": "pilot-create-full-name-input", "value": "QA-WS6 {{run}}" },
    { "do": "click", "testid": "pilot-create-submit-button" }
  ],
  "given": [],
  "expect": [{ "testid": "pilot-create-success", "state": "visible" }],
  "actual": [{ "testid": "pilot-create-error", "state": "visible" }],
  "missing": [],
  "notes": []
}
```

**Действия `do`:** `goto {url}` (только от `/`) · `fill {testid, value}` · `select {testid, value | label_contains}` ·
`click {testid}` · `click_if_enabled {testid}` (неактивную кнопку не жмёт и идёт дальше) ·
`wait_for {testid, state?}` · `save {as, response, field}` — взять поле из последнего ответа API.

**Проверки** (`given`, `expect`, `actual` — списки, внутри списка «и»):
- `{testid, state}` — `visible | hidden | enabled | disabled`;
- `{testid, equals | contains | not_contains | matches}` — текст; с `"attr": "…"` — атрибут, `"attr": "value"` — значение поля;
- `{response: "POST /api/v1/…", status: 201}` или `{response, field: "a.b", equals}` — последний ответ API.

**Подстановки:** `{{run}}` — уникальный суффикс; `{{today+1d 10:00}}` — для datetime-local; `{{today-2mo}}`,
`{{today}}` — для date; `{{now+90min}}`; `{{имя}}` из `save`; `$OPERATOR_EMAIL`. Время — киевское.

# Как заполнять

- `expect` — всё, что прямо названо в «Очікуваний результат», каждое отдельной проверкой: пять полей — пять проверок.
  Что проверить нельзя, назови в `notes`. `actual` — из «Фактичний результат».
- Не названное в описании не добавляй: соседний сбой, о котором баг молчит, не должен менять вердикт.
- `actual` должен отличать описанный сбой от любого другого поведения. Точный код, статус или формат
  из описания лучше, чем «не равно ожидаемому».
- `given` — что обязано выполниться, чтобы до бага вообще дошло. Гейты идут по порядку
  `PILOT → AIRCRAFT → ZONE → TIME_WINDOW` и останавливаются на первом провале.
- Вход делает раннер: `requires.session` = `operator`. Шаги `/login` и пароль в `steps` не пиши.
  Баг про сам вход или регистрацию — `"session": "none"`.
- Новый оператор всегда `L1`. Нужен выше — укажи `operator_level`, шаги всё равно составь.
- Данные каждый прогон создаёт свои: пилот и апарат через интерфейс, имена с `QA-WS6` и `{{run}}`, уникальные поля —
  с `{{run}}`. После создания — `wait_for` на сообщение об успехе. Чужие записи не трогай.
- Имя из описания дополни: `QA-WS6 <имя из бага> {{run}}`; в `select` ищи по `label_contains` с `{{run}}`.
- Только `data-testid`, найденные в `../skypermit/app` или `components`. CSS, XPath и поиск по тексту запрещены.
- У ссылки нет `data-testid` — перейди `goto` по её адресу (`save` даст id) и напиши об этом в `notes`.
- `missing` — чего не хватает, по пункту на строку. Заполнен — раннер не запускается. Пиши туда, только если
  без этого шаги составить нельзя; догадки о шагах, которых нет в описании, не придумывай.
