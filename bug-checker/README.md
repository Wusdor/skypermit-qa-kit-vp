# Баг-чекер SkyPermit

Берёт новые баги из Jira, повторяет их шаги в браузере и собирает страницу с доказательствами. Решает QA.

**Один раз:**

1. Зарегистрируй тестового оператора на https://skypermit.vercel.app/register (имя с `QA-WS6`, отдельный пароль).
2. `cd bug-checker && npm ci && npx playwright install chromium`
3. `cp .env.example .env` и впиши email и пароль.
4. `cd .. && node bug-checker/cli.mjs run --check` — должно быть «готово».

**Прогон:** `/check-bugs` в Claude Code; повторить один баг — `/check-bugs SKY-5`. Результат — `bug-checker/report/index.html`.

**Trace:** в папке `bug-checker` — `npx playwright show-trace runs/<KEY>/trace.zip`. Внутри cookie сессии, файл никому не отправляй.

Записи на стенде остаются навсегда: каждый прогон создаёт своих пилота и апарат с `QA-WS6` в имени.
