// Часть B: выполняет steps.json в браузере, собирает доказательства, ставит вердикт.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_URL, TIMEZONE, paths, writeJson } from './config.mjs';
import { list } from './steps.mjs';
import { resolveValue } from './values.mjs';

const HOST = new URL(BASE_URL).host;
const STEP_TIMEOUT = 10_000;
const VERDICT_TIMEOUT = 10_000;
const QUIET_MS = 500;
export class InfraError extends Error {} // стенд, вход, сеть: это не вердикт по багу
class DataGap extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (v, n = 300) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s && s.length > n ? `${s.slice(0, n)}…` : s; };
const apiKey = (method, url) => `${method} ${new URL(url).pathname}`;
const templ = (t) => new RegExp(`^${t.replace(/\{[^}]*\}/g, '[^/]+')}$`);

export function describe(a) {
  if (a.response) return `${a.response} → ${a.status ?? `${a.field}`}`;
  if (a.state) return `${a.testid}: ${a.state}`;
  const [op] = ['equals', 'contains', 'not_contains', 'matches'].filter((c) => a[c] !== undefined);
  return `${a.testid}${a.attr ? ` [${a.attr}]` : ''} ${{ equals: '=', contains: 'содержит', not_contains: 'не содержит', matches: '~' }[op]} «${short(a[op], 120)}»`;
}

async function observe(page, a, ctx) {
  const test = (value) => {
    const v = value === null || value === undefined ? null : String(value).trim();
    const r = (x) => resolveValue(String(x), ctx);
    if (v === null) return false;
    if (a.equals !== undefined) return v === r(a.equals);
    if (a.contains !== undefined) return v.includes(r(a.contains));
    if (a.not_contains !== undefined) return !v.includes(r(a.not_contains));
    return new RegExp(a.matches).test(v);
  };
  if (a.response) {
    const [method, path] = a.response.split(' ');
    const hit = ctx.responses.filter((x) => x.key.startsWith(`${method} `) && templ(path).test(x.key.split(' ')[1])).at(-1);
    if (!hit) return { ok: false, observed: 'запроса не было' };
    if (a.status !== undefined) return { ok: hit.status === a.status, observed: String(hit.status), detail: short(hit.body) };
    const value = a.field.split('.').reduce((o, k) => o?.[k], hit.body);
    return { ok: test(value), observed: value === undefined ? 'поля нет' : short(value) };
  }
  const el = page.getByTestId(resolveValue(a.testid, ctx));
  const count = await el.count();
  if (a.state === 'hidden') { const seen = count > 0 && (await el.first().isVisible()); return { ok: !seen, observed: seen ? 'виден' : 'не виден' }; }
  if (!count) return { ok: false, observed: 'элемента нет на странице' };
  if (count > 1) return { ok: false, observed: `элементов ${count}, нужен один` };
  if (a.state === 'visible') { const v = await el.isVisible(); return { ok: v, observed: v ? 'виден' : 'не виден' }; }
  if (a.state) { const on = await el.isEnabled(); return { ok: on === (a.state === 'enabled'), observed: on ? 'активен' : 'неактивен' }; }
  const value = a.attr === 'value' ? await el.inputValue() : a.attr ? await el.getAttribute(a.attr) : await el.innerText();
  return { ok: test(value), observed: value === null ? 'атрибута нет' : short(value) };
}
const observeAll = (page, asserts, ctx) => Promise.all(asserts.map(async (a) => ({ check: describe(a), ...(await observe(page, a, ctx)) })));
const allOk = (r) => r.length > 0 && r.every((x) => x.ok);

async function quiet(ctx) {
  const until = Date.now() + STEP_TIMEOUT;
  while (Date.now() < until) {
    if (ctx.pending.size === 0 && Date.now() - ctx.lastApi >= QUIET_MS) return;
    await sleep(50);
  }
}

async function doStep(page, s, ctx) {
  const testid = s.testid && resolveValue(s.testid, ctx);
  const el = testid && page.getByTestId(testid);
  switch (s.do) {
    case 'goto': {
      const url = resolveValue(s.url, ctx);
      const res = await page.goto(new URL(url, BASE_URL).href, { waitUntil: 'load', timeout: 30_000 });
      if (res && res.status() >= 500) throw new InfraError(`${url} → HTTP ${res.status()}`);
      await quiet(ctx);
      return url;
    }
    case 'fill': { const v = resolveValue(s.value, ctx); await el.fill(v, { timeout: STEP_TIMEOUT }); return v; }
    case 'select': {
      await el.waitFor({ state: 'visible', timeout: STEP_TIMEOUT });
      const want = resolveValue(s.value ?? s.label_contains, ctx);
      const until = Date.now() + STEP_TIMEOUT;
      for (;;) {
        const options = await el.locator('option').evaluateAll((os) => os.map((o) => ({ value: o.value, label: o.textContent.trim() })));
        const hit = options.filter((o) => (s.value !== undefined ? o.value === want : o.label.includes(want)));
        if (hit.length === 1) { await el.selectOption(hit[0].value); return hit[0].label; }
        if (hit.length > 1) throw new DataGap(`в «${testid}» подходит ${hit.length} вариантов по «${want}»`);
        if (Date.now() > until) throw new DataGap(`в «${testid}» нет варианта «${want}»`);
        await sleep(150);
      }
    }
    case 'click': await el.click({ timeout: STEP_TIMEOUT }); await sleep(100); await quiet(ctx); return '';
    case 'click_if_enabled': {
      await el.waitFor({ state: 'visible', timeout: STEP_TIMEOUT });
      if (!(await el.isEnabled())) return 'неактивна, нажатия не было';
      await el.click({ timeout: STEP_TIMEOUT }); await sleep(100); await quiet(ctx); return 'нажата';
    }
    case 'wait_for': {
      const want = s.state ?? 'visible';
      if (['visible', 'hidden'].includes(want)) await el.waitFor({ state: want, timeout: STEP_TIMEOUT });
      else {
        const until = Date.now() + STEP_TIMEOUT;
        while ((await el.isEnabled({ timeout: STEP_TIMEOUT })) !== (want === 'enabled')) { if (Date.now() > until) throw new DataGap(`«${testid}» не стал ${want}`); await sleep(100); }
      }
      return want;
    }
    case 'save': {
      const r = await observe(page, { response: s.response, field: s.field, matches: '.' }, ctx);
      if (!r.ok) throw new DataGap(`не сохранить ${s.as}: ${s.response} → ${r.observed}`);
      ctx.saved[s.as] = r.observed;
      return r.observed;
    }
    default: throw new DataGap(`неизвестное действие ${s.do}`);
  }
}

export async function openSession(context, need, env) {
  if (need !== 'operator') return null;
  if (!env.OPERATOR_EMAIL || !env.OPERATOR_PASSWORD) throw new InfraError('в bug-checker/.env нет OPERATOR_EMAIL или OPERATOR_PASSWORD (образец — .env.example)');
  let res;
  // Вход до старта trace: пароль не попадает в доказательства.
  try { res = await context.request.post(`${BASE_URL}/api/v1/auth/login`, { data: { email: env.OPERATOR_EMAIL, password: env.OPERATOR_PASSWORD }, timeout: 30_000 }); } catch (err) { throw new InfraError(`стенд недоступен: ${err.message.split('\n')[0]}`); }
  if (!res.ok()) throw new InfraError(`вход не удался: HTTP ${res.status()} — проверь bug-checker/.env и что оператор зарегистрирован`);
  const me = await res.json();
  return { level: me.authorisation_level, name: me.legal_name };
}

export async function newContext(browser) {
  const context = await browser.newContext({ baseURL: BASE_URL, timezoneId: TIMEZONE, locale: 'uk-UA', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  return context;
}

export async function runBug(browser, doc, { env, hooks = {} }) {
  const dir = join(paths.runs, doc.key);
  mkdirSync(dir, { recursive: true });
  for (const f of ['verdict.json', 'final.png', 'trace.zip', 'console.json', 'network.json']) rmSync(join(dir, f), { force: true });

  const now = new Date();
  const ctx = { now, run: now.toISOString().replace(/\D/g, '').slice(2, 14), email: env.OPERATOR_EMAIL, saved: {}, responses: [], pending: new Set(), lastApi: 0 };
  const consoleLog = [];
  const failed = [];
  const blocked = [];
  const context = await newContext(browser);
  try {
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
      if (url.host !== HOST || url.protocol !== 'https:') { blocked.push(url.host || url.protocol); return route.abort('blockedbyclient'); }
      return route.fallback();
    });
    if (hooks.route) await hooks.route(context);
    const session = hooks.session ? await hooks.session(context, doc) : await openSession(context, doc.requires?.session ?? 'operator', env);
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
    const page = await context.newPage();
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('ERR_BLOCKED_BY_CLIENT')) consoleLog.push({ type: m.type(), text: short(m.text(), 1000) }); });
    page.on('pageerror', (e) => consoleLog.push({ type: 'pageerror', text: short(e.message, 1000) }));
    const isApi = (r) => new URL(r.url()).pathname.startsWith('/api/');
    page.on('request', (r) => { if (isApi(r)) { ctx.pending.add(r); ctx.lastApi = Date.now(); } });
    page.on('requestfailed', (r) => {
      ctx.pending.delete(r); ctx.lastApi = Date.now();
      if (new URL(r.url()).host === HOST && r.failure()?.errorText !== 'net::ERR_ABORTED') failed.push({ method: r.method(), url: r.url(), status: 0, error: r.failure()?.errorText });
    });
    page.on('response', async (res) => {
      const r = res.request();
      const entry = { key: apiKey(r.method(), res.url()), status: res.status(), body: null };
      if (isApi(r)) {
        ctx.responses.push(entry);
        const text = await res.text().catch(() => '');
        try { entry.body = JSON.parse(text); } catch { entry.body = text; }
      }
      if (res.status() >= 400) failed.push({ method: r.method(), url: res.url(), status: res.status(), body: short(entry.body, 2000) });
      ctx.pending.delete(r); ctx.lastApi = Date.now();
    });

    const steps = [];
    let gap = null;
    let infra = null;
    const need = doc.requires?.operator_level;
    if (need && session && session.level < need) gap = `нужен оператор ${need}, у тестового — ${session.level}: через интерфейс уровень не поднять`;

    for (const [i, s] of (gap ? [] : list(doc.steps)).entries()) {
      const started = Date.now();
      const log = { n: i + 1, do: s.do, target: s.testid ?? s.url ?? s.as ?? '', ok: true };
      steps.push(log);
      try { log.value = short(await doStep(page, s, ctx), 200); } catch (err) {
        log.ok = false;
        log.error = err.message.split('\n')[0];
        if (err instanceof InfraError || /net::ERR|Target.*closed/.test(err.message)) infra = `шаг ${i + 1}: ${log.error}`;
        else gap = `шаг ${i + 1} (${s.do} ${log.target}) не выполнен: ${log.error}`;
      }
      log.ms = Date.now() - started;
      const down = ctx.responses.find((r) => r.status >= 500);
      if (down && !log.ok) { infra = `стенд ответил ${down.status} на ${down.key}`; gap = null; }
      if (!log.ok) break;
    }

    const parts = { given: list(doc.given), expect: list(doc.expect), actual: list(doc.actual) };
    let seen = { given: [], expect: [], actual: [] };
    let verdict = 'needs_data';
    let reason = gap;
    if (!gap && !infra) {
      const until = Date.now() + VERDICT_TIMEOUT;
      let previous = '';
      for (;;) {
        await quiet(ctx);
        seen = { given: await observeAll(page, parts.given, ctx), expect: await observeAll(page, parts.expect, ctx), actual: await observeAll(page, parts.actual, ctx) };
        const flags = [parts.given.length === 0 || allOk(seen.given), allOk(seen.expect), allOk(seen.actual)];
        const decided = flags[0] && flags[1] !== flags[2];
        // Решение принимаем, только если оно повторилось: страница могла не успеть обновиться.
        if (decided && previous === String(flags)) { verdict = flags[1] ? 'not_reproduced' : 'reproduced'; break; }
        if (Date.now() > until) {
          const down = ctx.responses.find((r) => r.status >= 500);
          if (down) { infra = `стенд ответил ${down.status} на ${down.key}`; break; }
          const bad = (r) => r.filter((x) => !x.ok).map((x) => `${x.check} — на деле ${x.observed}`).join('; ');
          reason = !flags[0] ? `условие проверки не выполнено, до бага дело не дошло: ${bad(seen.given)}`
            : flags[1] ? 'выполнились и ожидаемый, и фактический результат: проверки не различают их'
              : `поведение не похоже ни на ожидаемое, ни на описанное в баге: ${bad([...seen.expect, ...seen.actual])}`;
          break;
        }
        previous = String(flags);
        await sleep(400);
      }
      if (verdict !== 'needs_data' && !infra) {
        const main = verdict === 'reproduced' ? seen.expect.find((x) => !x.ok) : seen.expect[0];
        reason = verdict === 'reproduced' ? `ожидалось ${main.check}, на деле ${main.observed}` : `ожидаемый результат выполняется: ${seen.expect.map((x) => x.check).join('; ')}`;
      }
    }

    // Рамка вокруг проверяемого элемента — только для скриншота, после того как вердикт принят.
    const focus = [...parts.expect, ...parts.actual].find((a) => a.testid);
    if (focus && !gap && !infra) {
      await page.getByTestId(resolveValue(focus.testid, ctx)).first().evaluate((el) => { el.style.outline = '3px solid #e5484d'; el.style.outlineOffset = '3px'; }, null, { timeout: 1000 }).catch(() => {});
    }
    const evidence = steps.length ? { screenshot: null, trace: null, console: 'console.json', failed_requests: 'network.json' } : {};
    if (steps.length) { await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {}); await page.screenshot({ path: join(dir, 'final.png'), fullPage: true }).then(() => { evidence.screenshot = 'final.png'; }).catch(() => {}); }
    if (steps.length) {
      await context.tracing.stop({ path: join(dir, 'trace.zip') });
      evidence.trace = 'trace.zip';
      writeJson(join(dir, 'console.json'), consoleLog);
      writeJson(join(dir, 'network.json'), { failed, blocked_hosts: [...new Set(blocked)] });
    } else await context.tracing.stop();
    if (infra) throw new InfraError(infra);
    if (verdict !== 'needs_data' && !evidence.screenshot) throw new InfraError('скриншот не сохранился: вердикт без доказательств не ставим');

    const result = {
      key: doc.key, verdict, reason, notes: list(doc.notes),
      evidence, base_url: BASE_URL, run_at: now.toISOString(), operator_level: session?.level ?? null,
      checks: seen, steps, saved: ctx.saved,
    };
    writeJson(join(dir, 'verdict.json'), result);
    return result;
  } finally {
    await context.close().catch(() => {});
  }
}
