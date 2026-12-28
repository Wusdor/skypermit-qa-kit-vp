#!/usr/bin/env node
// Контроль изменений контракта API.
//   node scripts/api-diff.mjs <from> <to>     сравнить версии: v1, v2, v3, docs, baseline или путь к .md
//   node scripts/api-diff.mjs --accept <v>    принять версию как baseline (snapshots/baseline.json)
// Результат: reports/api-diff/<from>-<to>.json и .md, краткий отчёт — в stdout.
// Код выхода: 0 — сравнение прошло (есть изменения или нет), 2 — ошибка входа или разбора.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot } from './api-diff/snapshot.mjs';
import { diffSnapshots } from './api-diff/diff.mjs';
import { linkCases, loadCases } from './api-diff/cases.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(ROOT, 'snapshots', 'baseline.json');
const DOC = '03-api-contract.md';

export function load(name) {
  if (name === 'baseline') {
    if (!existsSync(BASELINE)) throw new Error('нет snapshots/baseline.json — создай: node scripts/api-diff.mjs --accept docs');
    return JSON.parse(readFileSync(BASELINE, 'utf8'));
  }
  let file;
  if (name === 'docs') file = join(ROOT, 'docs', DOC);
  else if (/^v\d+$/.test(name)) file = join(ROOT, 'contracts', name, DOC);
  else if (name.endsWith('.md') && basename(name) !== 'CHANGES.md') file = resolve(ROOT, name);
  else throw new Error(`не понимаю версию «${name}»: нужно v1, v2…, docs, baseline или путь к .md`);
  if (!existsSync(file)) throw new Error(`нет файла ${relative(ROOT, file)}`);
  return snapshot(readFileSync(file, 'utf8'), relative(ROOT, file));
}

export function compare(from, to, { casesDir = join(ROOT, 'test-cases') } = {}) {
  const a = load(from);
  const b = load(to);
  const { changes, review } = diffSnapshots(a, b);
  const cases = existsSync(casesDir) ? loadCases(casesDir, ROOT) : [];
  for (const c of changes) c.test_cases = linkCases(c, cases, a);
  return { from, to, changes, review };
}

const cell = (v) => (v === null || v === undefined ? '—' : String(v).replace(/\|/g, '\\|').replace(/\n/g, ' '));
export function render(r) {
  if (!r.changes.length && !r.review.length) return `${r.from} → ${r.to}: змін немає (изменений нет)\n`;
  const n = (cls) => r.changes.filter((c) => c.class === cls).length;
  const lines = [`# Контракт: ${r.from} → ${r.to}`, '', `breaking: ${n('breaking')} · non-breaking: ${n('non-breaking')} · правки текста: ${r.review.length} (не связаны с изменениями выше: ${r.review.filter((x) => !x.related.length).length})`, ''];
  if (r.changes.length) {
    lines.push('| ID | Класс | Что | Где | Было | Стало |', '|---|---|---|---|---|---|');
    for (const c of r.changes) lines.push(`| ${c.id} | ${c.class} | ${c.kind} | ${cell(c.where)} | ${cell(c.before)} | ${cell(c.after)} |`);
    lines.push('', '## Кейсы', '');
    for (const c of r.changes) {
      const list = (level) => c.test_cases.filter((t) => t.level === level);
      const upd = list('update'), chk = list('check');
      if (!upd.length && !chk.length) {
        lines.push(`- **${c.id}** ${c.where}: ${c.class === 'non-breaking' ? 'старые кейсы не затронуты, нужен новый' : 'кейсов нет — пробел покрытия'}`);
        continue;
      }
      lines.push(`- **${c.id}** ${c.where}`);
      if (upd.length) lines.push(`  - обновить (${upd.length}): ${upd.map((t) => t.id).join(', ')}`);
      if (chk.length) lines.push(`  - проверить (${chk.length}): ${chk.map((t) => t.id).join(', ')}`);
    }
  }
  if (r.review.length) {
    lines.push('', '## Текст изменился, класс определяет человек', '');
    for (const x of [...r.review].sort((p, q) => p.related.length - q.related.length)) lines.push(`- ${cell(x.where)}${x.related.length ? ` (связано с ${x.related.join(', ')})` : ''}`, `  - было: ${cell(x.before)}`, `  - стало: ${cell(x.after)}`);
  }
  return `${lines.join('\n')}\n`;
}

function main(argv) {
  if (argv[0] === '--accept' && argv.length === 2 && argv[1] !== 'baseline') {
    const snap = load(argv[1]);
    mkdirSync(dirname(BASELINE), { recursive: true });
    writeFileSync(BASELINE, `${JSON.stringify(snap, null, 2)}\n`);
    console.log(`baseline = ${snap.source}`);
    return;
  }
  if (argv.length !== 2 || argv.some((a) => a.startsWith('-'))) throw new Error('использование: node scripts/api-diff.mjs <from> <to> | --accept <версия>');
  const result = compare(argv[0], argv[1]);
  const dir = join(ROOT, 'reports', 'api-diff');
  const name = argv.map((a) => a.replace(/[^\w-]+/g, '_')).join('-');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
  const text = render(result);
  writeFileSync(join(dir, `${name}.md`), text);
  console.log(text);
  console.log(`Полный результат: reports/api-diff/${name}.json`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (err) { console.error(`api-diff: ${err.message}`); process.exit(2); }
}
