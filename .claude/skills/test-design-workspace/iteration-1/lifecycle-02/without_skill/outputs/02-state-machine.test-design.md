# Тест-дизайн: BV / EP / ST по specs/02-state-machine.md

Источник: `specs/02-state-machine.md` (снимок «02 — State Machine», SPD). Все ожидаемые результаты трассируются к разделам этого файла. Чего в тексте нет — вынесено в раздел «Неопределённости».

## 1. Классы эквивалентности (EP)

### EP-1. Исходное состояние (раздел States, таблица переходов)

| ID | Класс | Представитель | Ожидание | Цитата |
| --- | --- | --- | --- | --- |
| EP-1.1 | Состояния с легальными действиями, не терминальные | `DRAFT`, `UNDER_REVIEW`, `APPROVED` | Хотя бы одно действие легально | «Terminal: no» для DRAFT/UNDER_REVIEW/APPROVED |
| EP-1.2 | Транзитное состояние | `SUBMITTED` | Не наблюдается в покое; переходы только автоматические (+cancel в узком окне) | «a request should never be observed sitting in `SUBMITTED`» |
| EP-1.3 | Терминальные состояния | `REJECTED`, `CANCELLED`, `COMPLETED` | Любое действие -> `409` | «`REJECTED`→anything, `CANCELLED`→anything, `COMPLETED`→anything … illegal and returns `409`» |

### EP-2. Действие

| ID | Класс | Представитель | Ожидание | Цитата |
| --- | --- | --- | --- | --- |
| EP-2.1 | Вызываемое оператором | `submit`, `cancel` | Легально только для пар из таблицы | «Operator-initiated» |
| EP-2.2 | Вызываемое ревьюером | `approve`, `reject` | Только из `UNDER_REVIEW`; нужен `X-Reviewer-Id`; у `reject` обязателен `note` | «Reviewer-only (`X-Reviewer-Id`)», «`note` required» |
| EP-2.3 | Maintenance | `complete` | Только из `APPROVED`, только через maintenance-эндпоинт | «Maintenance endpoint only» |
| EP-2.4 | Автоматические исходы submit | gates pass / gates fail | Не вызываются напрямую; результат submit | «Not a caller-invoked action» |

### EP-3. Результат submit из DRAFT

| ID | Класс | Ожидание | Цитата |
| --- | --- | --- | --- |
| EP-3.1 | Все гейты пройдены | `UNDER_REVIEW` | «gates pass, automatic -> UNDER_REVIEW» |
| EP-3.2 | Хотя бы один гейт провален | `REJECTED`, заполнены `failing_gate` и `rejection_reason` | «`failing_gate`/`rejection_reason` populated» |
| EP-3.3 | Гейт провален из-за пересечения расписания с `APPROVED`/`UNDER_REVIEW` другой заявки того же борта | `REJECTED` (при том что `validate` ранее прошёл) | «a request that passed `validate` can still fail at `submit`» |

### EP-4. Статус конкурирующей заявки в проверке пересечения (раздел Aircraft schedule overlap)

| ID | Класс | Представитель | Ожидание |
| --- | --- | --- | --- |
| EP-4.1 | Учитываются | `APPROVED`, `UNDER_REVIEW` | Пересечение с такой заявкой роняет гейт `AIRCRAFT`/`TIME_WINDOW` |
| EP-4.2 | Не учитываются | `DRAFT`, `REJECTED`, `CANCELLED`, `COMPLETED` | Пересечение игнорируется |

### EP-5. Отмена `APPROVED` по времени до `window_start`

| ID | Класс | Ожидание | Цитата |
| --- | --- | --- | --- |
| EP-5.1 | Более 2 ч до `window_start` | `CANCELLED` | «allowed up to 2 hours before `window_start`» |
| EP-5.2 | Менее 2 ч до `window_start` (включая после начала окна) | `409` | «Closer than that … `409`» |

## 2. Граничные значения (BV)

Единственная числовая граница в тексте: дедлайн отмены `APPROVED` — 2 часа до `window_start`. Точка границы: `window_start - 2h`. Три значения на границу (T = `window_start`, now — момент вызова cancel):

| ID | now | Остаток до `window_start` | Ожидание | Основание |
| --- | --- | --- | --- | --- |
| BV-1.1 | T - 2h - 1 мин | 2 ч 1 мин | `CANCELLED` | «up to 2 hours before» |
| BV-1.2 | T - 2h ровно | 2 ч 00 мин | Не определено (включительная ли граница) | см. U-1 |
| BV-1.3 | T - 2h + 1 мин | 1 ч 59 мин | `409` | «Closer than that» |

Дополнительные контрольные точки (не граница, а крайние значения диапазона EP-5.2):

| ID | now | Ожидание |
| --- | --- | --- |
| BV-2.1 | T (ровно начало окна) | `409` |
| BV-2.2 | T + 1 мин (окно уже началось) | Явно в тексте не сказано; по «Closer than that» ожидается `409`, но см. U-2 |

Шаг 1 минута принят как условный: единица минимального различимого интервала в спеке не задана (U-3).

## 3. Таблица состояние x действие (ST)

Полная матрица: 7 состояний x 5 действий (`submit`, `approve`, `reject`, `complete`, `cancel`) = 35 ячеек. Легальные ячейки: 7 (одна условная). Остальные 28 -> `409` («Any `(from, action)` pair not listed here is illegal and must return `409`»).

Обозначения: OK — легально; 409 — нелегально; ? — в спеке не определено.

| Состояние \ Действие | submit | approve | reject | complete | cancel |
| --- | --- | --- | --- | --- | --- |
| `DRAFT` | OK -> `UNDER_REVIEW` или `REJECTED` | 409 | 409 | 409 | OK -> `CANCELLED` |
| `SUBMITTED` | ? (U-4) | ? (U-4) | ? (U-4) | ? (U-4) | OK -> `CANCELLED` (только в узком окне, U-5) |
| `UNDER_REVIEW` | 409 (прямо названо) | OK -> `APPROVED` | OK -> `REJECTED` | 409 | OK -> `CANCELLED` |
| `APPROVED` | 409 | 409 | 409 | OK -> `COMPLETED` | OK -> `CANCELLED` при >= 2 ч до `window_start`, иначе 409 |
| `REJECTED` | 409 | 409 | 409 | 409 | 409 |
| `CANCELLED` | 409 | 409 | 409 | 409 | 409 |
| `COMPLETED` | 409 | 409 | 409 | 409 | 409 |

### Тест-кейсы по ячейкам (каждая ячейка — отдельная проверка)

Легальные:

| ID | Из | Действие | Ожидание | Цитата |
| --- | --- | --- | --- | --- |
| ST-01 | `DRAFT` | submit (гейты пройдены) | `UNDER_REVIEW`; `SUBMITTED` в покое не виден | таблица, строка 1 |
| ST-02 | `DRAFT` | submit (гейт провален) | `REJECTED` + `failing_gate`, `rejection_reason` | таблица, строка 1 и 3 |
| ST-03 | `DRAFT` | cancel | `CANCELLED` | «DRAFT / cancel / CANCELLED» |
| ST-04 | `UNDER_REVIEW` | approve (с `X-Reviewer-Id`) | `APPROVED`, создана строка `ReviewAction` | «writes a `ReviewAction` row» |
| ST-05 | `UNDER_REVIEW` | reject (с `X-Reviewer-Id`, с `note`) | `REJECTED` | «`note` required» |
| ST-06 | `UNDER_REVIEW` | cancel | `CANCELLED` | таблица |
| ST-07 | `APPROVED` | complete (maintenance-эндпоинт) | `COMPLETED` | «Maintenance endpoint only» |
| ST-08 | `APPROVED` | cancel, >2 ч до `window_start` | `CANCELLED` | см. BV-1.1 |
| ST-09 | `SUBMITTED` | cancel | `CANCELLED` — воспроизводимость в тесте под вопросом (U-5) | «only reachable in the narrow window» |

Нелегальные (все -> `409`), по состоянию:

| ID | Из | Действия -> 409 |
| --- | --- | --- |
| ST-10 | `DRAFT` | approve, reject, complete |
| ST-11 | `UNDER_REVIEW` | submit (прямо названо в спеке), complete |
| ST-12 | `APPROVED` | submit, approve, reject |
| ST-13 | `APPROVED` | cancel, <2 ч до `window_start` (см. BV-1.3, BV-2.1) |
| ST-14 | `REJECTED` | submit, approve, reject, complete, cancel |
| ST-15 | `CANCELLED` | submit, approve, reject, complete, cancel |
| ST-16 | `COMPLETED` | submit, approve, reject, complete, cancel |

Итого нелегальных ячеек, закрытых ST-10…ST-16 (без `SUBMITTED` и без условной): 3 + 2 + 3 + 5 + 5 + 5 = 23, плюс 5 ячеек `SUBMITTED` в «?», плюс `APPROVED`/cancel близко к окну (ST-13) = 28 + 7 легальных = 35.

### Негативные проверки внутри легальных переходов

| ID | Проверка | Ожидание | Цитата |
| --- | --- | --- | --- |
| ST-20 | `UNDER_REVIEW` -> approve без `X-Reviewer-Id` | Код ответа не определён (U-6) | «Reviewer-only» |
| ST-21 | `UNDER_REVIEW` -> reject без `note` | Код ответа не определён (U-6); `note` обязателен | «`note` required» |
| ST-22 | `APPROVED` -> complete не через maintenance-эндпоинт / по истечении времени | Статус не меняется сам по себе | «never inferred from elapsed time» |
| ST-23 | Заявка `APPROVED` после `window_end` без вызова complete | Остаётся `APPROVED` | «never inferred from elapsed time» |
| ST-24 | Любой переход: запись в аудит-лог | Каждое изменение `state` логируется | «Implementation note» (код/триггер БД; уровень API не проверяется спекой) |

### Сценарии пересечения расписания (связка EP-4 и ST)

| ID | Сценарий | Ожидание |
| --- | --- | --- |
| ST-30 | A: `validate` пройден; B (тот же борт, пересекающееся окно) переведена в `APPROVED`; затем submit A | A -> `REJECTED` (ожидаемое поведение, не баг) |
| ST-31 | B в `UNDER_REVIEW`, submit A | A -> `REJECTED` |
| ST-32 | B в `DRAFT`/`REJECTED`/`CANCELLED`/`COMPLETED`, submit A | Пересечение не учитывается |

## 4. Неопределённости

| ID | Вопрос | Как отражать в кейсах |
| --- | --- | --- |
| U-1 | Включительна ли граница ровно в 2 ч (`>= 2h` или `> 2h`) | BV-1.2: «ожидаемый результат не определён», сослаться на «05 — Open Questions» при наличии OQ |
| U-2 | Явно не описана отмена `APPROVED` после старта `window_start` | Выводится из «Closer than that», но не сказано явно |
| U-3 | Гранулярность времени (секунды/минуты) и часовой пояс сравнения | Шаг 1 мин условный |
| U-4 | `SUBMITTED` + submit/approve/reject/complete: вызывается ли `409` или другое; общее правило «все прочие пары -> 409» формально покрывает, но состояние не наблюдаемо | Не ассертить; отметить как непроверяемое через API |
| U-5 | «Narrow window» для `SUBMITTED` + cancel не определено количественно; гонка | ST-09 — только как идея, нужен контроль гейтов/задержки |
| U-6 | Коды ответов (не `409`) для отсутствия `X-Reviewer-Id`, пустого `note`, вызова approve/reject не ревьюером — в этом файле не заданы | Не брать по аналогии с «03 — API Contract»; сверять с ним отдельно |
| U-7 | Что именно считается «maintenance endpoint» и кто его вызывает (роль/аутентификация) | Вне этого файла |
| U-8 | Разрешён ли `REJECTED` из `SUBMITTED` в результате reject ревьюера (стрелки диаграммы vs таблица) | Диаграмма показывает `reject` из `UNDER_REVIEW` и `APPROVED`-подобную стрелку, но таблица допускает только `UNDER_REVIEW`; действует таблица («one row per legal transition») |
| U-9 | Диаграмма показывает стрелку из `APPROVED` к `REJECTED`? Текст диаграммы неоднозначен (`◄─┴──reject──┘`); таблица не содержит `APPROVED`/reject | ST-12: `APPROVED` + reject -> `409` по таблице; расхождение отметить |
