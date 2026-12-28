// Контракт steps.json: проверка до запуска браузера. Ошибки формата (errors) — вина составителя шагов,
// их исправляют; пробелы (gaps) — «потрібні дані», это уже вердикт.
import { KEY } from './config.mjs';
import { RESERVED } from './values.mjs';
import { inSpec } from './testids.mjs';

const ACTIONS = {
  goto: ['url'], fill: ['testid', 'value'], select: ['testid'], click: ['testid'], click_if_enabled: ['testid'],
  wait_for: ['testid'], save: ['as', 'response', 'field'],
};
const STATES = ['visible', 'hidden', 'enabled', 'disabled'];
const CHECKS = ['equals', 'contains', 'not_contains', 'matches'];
const RESPONSE = /^(GET|POST|PUT|PATCH|DELETE) \/api\/v1\/[\w/{}-]+$/;
export const list = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);

function checkAssertion(a, at, errors) {
  if (!a || typeof a !== 'object') { errors.push(`${at}: не объект`); return; }
  if (a.response !== undefined) {
    if (!RESPONSE.test(a.response)) errors.push(`${at}: response должен быть вида «POST /api/v1/aircraft», получено «${a.response}»`);
    if (a.status === undefined && !a.field) errors.push(`${at}: для response нужен status или field`);
    if (a.status !== undefined && !Number.isInteger(a.status)) errors.push(`${at}: status — целое число`);
    if (a.field && !CHECKS.some((c) => a[c] !== undefined)) errors.push(`${at}: для field нужно ${CHECKS.join(' | ')}`);
    return;
  }
  if (typeof a.testid !== 'string') { errors.push(`${at}: нужен testid или response`); return; }
  if (a.state !== undefined) { if (!STATES.includes(a.state)) errors.push(`${at}: state — ${STATES.join(' | ')}`); return; }
  if (!CHECKS.some((c) => a[c] !== undefined)) errors.push(`${at}: нужно state или ${CHECKS.join(' | ')}`);
  if (a.matches !== undefined) { try { new RegExp(a.matches); } catch { errors.push(`${at}: matches — неверное выражение`); } }
}

export function validateSteps(doc, key, testids) {
  const errors = [];
  const gaps = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { errors: ['steps.json — не объект'], gaps };
  if (!KEY.test(key) || doc.key !== key) errors.push(`key: «${doc.key}», ожидался «${key}»`);
  const missing = list(doc.missing).filter((m) => typeof m === 'string' && m.trim());
  gaps.push(...missing);
  if (JSON.stringify(doc).includes('OPERATOR_PASSWORD')) errors.push('пароль в шагах запрещён: вход делает раннер, укажи requires.session');
  if (/data-testid|>>|xpath=|css=|text=/.test(JSON.stringify([doc.steps, doc.expect, doc.actual, doc.given]))) errors.push('только значения data-testid: CSS, XPath и поиск по тексту запрещены');

  const steps = list(doc.steps);
  const saved = new Set();
  const used = new Set();
  const templates = (v, at) => {
    for (const m of String(v ?? '').matchAll(/\{\{([^{}]+)\}\}/g)) {
      const n = m[1].trim();
      if (!RESERVED(n) && !saved.has(n)) errors.push(`${at}: {{${n}}} не дата, не run и не сохранено раньше шагом save`);
    }
  };
  steps.forEach((s, i) => {
    const at = `шаг ${i + 1}`;
    const need = ACTIONS[s?.do];
    if (!need) { errors.push(`${at}: неизвестное действие «${s?.do}», можно ${Object.keys(ACTIONS).join(', ')}`); return; }
    for (const f of need) if (typeof s[f] !== 'string') errors.push(`${at} (${s.do}): нужно поле ${f}`);
    if (s.do === 'goto' && !/^\/(?!\/)/.test(s.url ?? '')) errors.push(`${at}: url только относительный, от /`);
    if (s.do === 'select' && (s.label_contains === undefined) === (s.value === undefined)) errors.push(`${at}: select — ровно одно из value, label_contains`);
    if (s.do === 'wait_for' && s.state !== undefined && !STATES.includes(s.state)) errors.push(`${at}: state — ${STATES.join(' | ')}`);
    if (s.do === 'save' && !RESPONSE.test(s.response ?? '')) errors.push(`${at}: response должен быть вида «POST /api/v1/pilots»`);
    for (const f of ['url', 'value', 'label_contains', 'testid']) templates(s[f], at);
    if (s.testid) used.add(s.testid);
    if (s.do === 'save' && s.as) { if (!/^[a-z][a-z0-9_]*$/.test(s.as) || RESERVED(s.as)) errors.push(`${at}: as — имя латиницей`); saved.add(s.as); }
  });
  for (const part of ['given', 'expect', 'actual']) list(doc[part]).forEach((a, i) => {
    checkAssertion(a, `${part}[${i}]`, errors);
    for (const f of ['testid', ...CHECKS]) templates(a?.[f], `${part}[${i}]`);
    if (a?.testid) used.add(a.testid);
  });

  for (const id of used) {
    const probe = id.replace(/\{\{[^{}]+\}\}/g, 'x1');
    if (testids.has(probe)) continue;
    const spec = inSpec(id);
    gaps.push(`data-testid «${id}» нет в коде приложения. ${spec ? 'В спецификации 04 он есть — это отдельный баг SkyPermit, его надо завести' : 'В спецификации 04 он тоже не назван'}`);
  }
  if (!gaps.length) {
    if (!steps.length) errors.push('нет ни шагов, ни missing');
    for (const part of ['expect', 'actual']) if (!list(doc[part]).length) errors.push(`${part} пуст: без него вердикт не поставить`);
    if (list(doc.expect).length && JSON.stringify(list(doc.expect)) === JSON.stringify(list(doc.actual))) errors.push('expect и actual совпадают');
    const { session, operator_level: level } = doc.requires ?? {};
    if (session !== undefined && !['operator', 'none'].includes(session)) errors.push('requires.session — operator | none');
    if (level !== undefined && !/^L[1-3]$/.test(level)) errors.push('requires.operator_level — L1 | L2 | L3');
  }
  return { errors, gaps };
}
