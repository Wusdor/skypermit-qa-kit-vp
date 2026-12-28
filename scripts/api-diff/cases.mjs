// Связь изменений с кейсами в test-cases/. Два уровня:
//   update — кейс вызывает изменённое или проверяет его в ожидаемом результате;
//   check  — изменённое лишь упомянуто, задето подготовкой данных или обоснованием.

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { endpointsIn, normPath } from './snapshot.mjs';

// UI-кейсы обращаются к API через кнопки: без этой карты связь потерялась бы.
const BUTTONS = {
  'flight-request-validate-button': 'POST /flight-requests/{id}/validate',
  'flight-request-submit-button': 'POST /flight-requests/{id}/submit',
  'flight-request-cancel-button': 'POST /flight-requests/{id}/cancel',
  'flight-request-create-submit-button': 'POST /flight-requests',
  'reviewer-approve-button': 'POST /flight-requests/{id}/approve',
  'reviewer-reject-button': 'POST /flight-requests/{id}/reject',
  'pilot-create-submit-button': 'POST /pilots',
  'aircraft-create-submit-button': 'POST /aircraft',
  'operator-register-submit-button': 'POST /operators',
  'operator-login-submit-button': 'POST /auth/login',
  'operator-logout-button': 'POST /auth/logout',
};
const ACTIVE = ['preconditions', 'steps', 'expected result', 'test data'];

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []);
}

const toRegex = (key) => {
  const [method, path] = key.split(' ');
  const body = normPath(path).split('/').map((s) => (/^\{.*\}$/.test(s) ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
  return new RegExp(`^${method} ${body}$`);
};

export function loadCases(dir, root = dir) {
  return walk(dir).sort().map((file) => {
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const sections = { head: '' };
    let current = 'head';
    for (const line of text.split('\n')) {
      const h = line.match(/^##\s+(.*)$/);
      if (h) { current = h[1].trim().toLowerCase(); sections[current] = ''; continue; }
      sections[current] += `${line}\n`;
    }
    const calls = {};
    for (const [name, body] of Object.entries(sections)) {
      const keys = endpointsIn(body).map((e) => { const [m, p] = e.split(' '); return `${m} ${normPath(p)}`; });
      for (const [button, key] of Object.entries(BUTTONS)) if (body.includes(button)) keys.push(key);
      calls[name] = [...new Set(keys)];
    }
    const docRef = sections.head.match(/\*\*Doc ref:\*\*(.*)/)?.[1] ?? '';
    const numbers = docRef.split(';').filter((p) => /\b03\b|03-api|03 — API/.test(p)).flatMap((p) => [...p.matchAll(/#(\d+)/g)].map((m) => Number(m[1])));
    return { id: file.split('/').at(-1).replace(/\.md$/, ''), file: relative(root, file), sections, calls, numbers };
  });
}

const hasToken = (text, token) => new RegExp(`(^|[^A-Za-z0-9_])${String(token).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_])`).test(text ?? '');

export function linkCases(change, cases, snapA) {
  // Новое и расширенное старые кейсы не ломает: для него пишут новые.
  if (change.class === 'non-breaking') return [];
  const out = [];
  const regexes = change.endpoints.map(toRegex);
  const numbers = change.endpoints.map((k) => snapA.endpoints[k]?.number).filter(Boolean);
  const byToken = /field|enum/.test(change.kind);
  const tokens = byToken ? change.tokens.filter((t) => change.before && String(change.before).includes(t)) : [];
  for (const c of cases) {
    const active = ACTIVE.filter((s) => (c.calls[s] ?? []).some((k) => regexes.some((r) => r.test(k))));
    const mentioned = active.length > 0 || Object.values(c.calls).flat().some((k) => regexes.some((r) => r.test(k))) || c.numbers.some((n) => numbers.includes(n));
    const inSections = (list) => Object.keys(c.sections).filter((s) => list.some((t) => hasToken(c.sections[s], t)));
    let level = null;
    let why = '';
    if (change.global && tokens.length) {
      const hit = inSections(tokens);
      if (!hit.length) continue;
      level = hit.some((s) => ['steps', 'expected result'].includes(s)) ? 'update' : 'check';
      why = `${tokens.join(', ')} → ${hit.join(', ')}`;
    } else if (/^status_/.test(change.kind)) {
      const codes = change.old_codes ?? [];
      const hit = inSections(codes);
      if (change.endpoints.length && !mentioned) continue;
      if (!hit.length) continue;
      level = hit.includes('expected result') && (change.global || active.length) ? 'update' : 'check';
      why = `код ${codes.join(', ')} → ${hit.join(', ')}`;
    } else if (/^request_field_(required_added|became_required)$/.test(change.kind)) {
      if (!mentioned) continue;
      level = active.length ? 'update' : 'check';
      why = active.length ? `отправляет запрос: ${active.join(', ')}` : 'эндпоинт только упомянут';
    } else if (/field_removed|field_renamed/.test(change.kind)) {
      const hit = inSections(tokens);
      if (!mentioned || !hit.length) continue;
      level = hit.some((s) => ['steps', 'expected result', 'test data'].includes(s)) ? 'update' : 'check';
      why = `${tokens.join(', ')} → ${hit.join(', ')}`;
    } else if (/access_|header_|gate_order|result_state/.test(change.kind)) {
      if (!mentioned) continue;
      level = 'check';
      why = active.length ? `вызывает: ${active.join(', ')}` : 'эндпоинт только упомянут';
    } else {
      if (!mentioned) continue;
      level = active.length ? 'update' : 'check';
      why = active.length ? `вызывает: ${active.join(', ')}` : 'эндпоинт только упомянут';
    }
    out.push({ id: c.id, file: c.file, level, why });
  }
  return out.sort((x, y) => (x.level === y.level ? (x.file < y.file ? -1 : 1) : x.level === 'update' ? -1 : 1));
}
