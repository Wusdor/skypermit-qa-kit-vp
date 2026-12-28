#!/usr/bin/env node
// Баг-чекер SkyPermit. Команды идут по порядку:
//   queue [--force KEY…]  что нового среди bugs/*.json
//   check                 проверить runs/<KEY>/steps.json; пробелы → вердикт needs_data
//   run --check           готово ли окружение: .env, браузер, стенд, вход
//   run [KEY…]            выполнить проверенные шаги в браузере
//   report                собрать report/index.html
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_URL, KEY, paths, readEnv, readJson, writeJson } from './lib/config.mjs';
import { buildQueue, markProcessed } from './lib/jira.mjs';
import { validateSteps } from './lib/steps.mjs';
import { loadTestids } from './lib/testids.mjs';

const LABEL = { reproduced: 'воспроизведён', not_reproduced: 'не воспроизведён', needs_data: 'нужны данные' };
const [cmd, ...args] = process.argv.slice(2);
const keysFrom = (list) => { const bad = list.filter((k) => !KEY.test(k)); if (bad.length) throw new Error(`не ключ Jira: ${bad.join(', ')}`); return list; };

function inspect(key, testids) {
  const file = join(paths.runs, key, 'steps.json');
  if (!existsSync(file)) return { key, errors: ['нет steps.json — субагент не отработал'], gaps: [], doc: null };
  let doc;
  try { doc = readJson(file); } catch (err) { return { key, errors: [err.message], gaps: [], doc: null }; }
  return { key, doc, ...validateSteps(doc, key, testids) };
}

async function launch() {
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch { throw new Error('не установлен playwright: cd bug-checker && npm ci && npx playwright install chromium'); }
  try { return await chromium.launch({ headless: true }); } catch (err) {
    throw new Error(/Executable doesn't exist/.test(err.message) ? 'нет браузера: cd bug-checker && npx playwright install chromium' : `браузер не запустился: ${err.message.split('\n')[0]}. Если это песочница Claude Code — запусти команду в обычном терминале`);
  }
}

async function main() {
  if (cmd === 'queue') {
    const force = args[0] === '--force' ? keysFrom(args.slice(1)) : [];
    if (args.length && args[0] !== '--force') throw new Error('queue [--force KEY…]');
    const q = buildQueue({ force });
    // Старый вердикт нового в очереди бага убираем, чтобы страница не показала его как свежий.
    for (const x of q.new) for (const f of ['verdict.json', 'steps.json']) rmSync(join(paths.runs, x.key, f), { force: true });
    console.log(JSON.stringify(q, null, 2));
    return;
  }
  if (cmd === 'check') {
    const q = readJson(paths.queue);
    const testids = loadTestids();
    let bad = 0;
    for (const { key } of q.new) {
      if (existsSync(join(paths.runs, key, 'verdict.json'))) continue;
      const r = inspect(key, testids);
      if (r.errors.length) { bad++; console.log(`${key}: ИСПРАВИТЬ steps.json\n  - ${r.errors.join('\n  - ')}`); continue; }
      if (r.gaps.length) {
        const reason = r.gaps.join('; ');
        writeJson(join(paths.runs, key, 'verdict.json'), { key, verdict: 'needs_data', reason, notes: [r.doc.notes ?? []].flat(), evidence: {}, base_url: BASE_URL, run_at: new Date().toISOString(), checks: {}, steps: [] });
        markProcessed(key, 'needs_data');
        console.log(`${key}: ${LABEL.needs_data} — ${reason}`);
      } else console.log(`${key}: готов к запуску`);
    }
    process.exitCode = bad ? 1 : 0;
    return;
  }
  if (cmd === 'run') {
    const { newContext, openSession, runBug, InfraError } = await import('./lib/runner.mjs');
    const env = readEnv();
    const browser = await launch();
    try {
      if (args[0] === '--check') {
        const context = await newContext(browser);
        const session = await openSession(context, 'operator', env);
        console.log(`готово: браузер запускается, стенд отвечает, вход выполнен, уровень оператора ${session.level}`);
        return;
      }
      const testids = loadTestids();
      const wanted = args.length ? keysFrom(args) : readJson(paths.queue).new.map((x) => x.key).filter((k) => !existsSync(join(paths.runs, k, 'verdict.json')));
      if (!wanted.length) { console.log('запускать нечего'); return; }
      for (const key of wanted) {
        const r = inspect(key, testids);
        if (r.errors.length || r.gaps.length) { console.log(`${key}: не запущен — сначала check (${[...r.errors, ...r.gaps][0]})`); process.exitCode = 1; continue; }
        try {
          const v = await runBug(browser, r.doc, { env });
          markProcessed(key, v.verdict);
          console.log(`${key}: ${LABEL[v.verdict]} — ${v.reason}`);
        } catch (err) {
          if (!(err instanceof InfraError)) throw err;
          // Сбой стенда — не вердикт: баг остаётся в очереди и пойдёт в следующий прогон.
          console.log(`${key}: БЕЗ ВЕРДИКТА, сбой окружения — ${err.message}`);
          process.exitCode = 1;
        }
      }
    } finally { await browser.close(); }
    return;
  }
  if (cmd === 'report') {
    const { buildReport } = await import('./lib/report.mjs');
    const r = buildReport();
    for (const v of r.rows) console.log(`${v.key} | ${LABEL[v.verdict]} | ${v.reason}`);
    for (const s of r.skipped) console.log(`${s.key} | пропущен | ${s.reason}`);
    for (const p of r.pending) console.log(`${p.key} | БЕЗ ВЕРДИКТА`);
    console.log(`Страница: bug-checker/${r.file}`);
    return;
  }
  throw new Error('команды: queue, check, run, report');
}
main().catch((err) => { console.error(`bug-checker: ${err.message}`); process.exitCode = 2; });
