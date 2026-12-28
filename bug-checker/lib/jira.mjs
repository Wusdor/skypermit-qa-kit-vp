// Часть A: что пришло из Jira и что из этого ещё не обработано.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { KEY, paths, readJson, writeJson } from './config.mjs';

const name = (v) => (typeof v === 'string' ? v : v?.name ?? '');

// Ответ MCP приходит в разной обёртке (строка, блоки content, объект) — ищем задачи рекурсивно.
export function extractIssues(value, found = new Map(), depth = 0) {
  if (depth > 12 || value === null || value === undefined) return found;
  if (typeof value === 'string') {
    const t = value.trim();
    if (/^[{[]/.test(t)) { try { extractIssues(JSON.parse(t), found, depth + 1); } catch { /* обычный текст */ } }
    return found;
  }
  if (Array.isArray(value)) { for (const v of value) extractIssues(v, found, depth + 1); return found; }
  if (typeof value === 'object') {
    if (typeof value.key === 'string' && KEY.test(value.key) && value.fields && typeof value.fields === 'object') {
      const f = value.fields;
      if (typeof f.summary === 'string') {
        found.set(value.key, {
          key: value.key,
          summary: f.summary,
          type: name(f.issuetype),
          status: name(f.status),
          status_category: name(f.status?.statusCategory),
          priority: name(f.priority),
          labels: Array.isArray(f.labels) ? f.labels : [],
          updated: f.updated ?? null,
          description: typeof f.description === 'string' ? f.description : f.description === null || f.description === undefined ? null : JSON.stringify(f.description),
          has_description_field: 'description' in f,
        });
      }
      return found;
    }
    for (const v of Object.values(value)) extractIssues(v, found, depth + 1);
  }
  return found;
}

// «Баг изменили» = изменился его смысл. Поле updated не годится: оно меняется и от комментария QA.
export const fingerprint = (bug) => createHash('sha256').update(JSON.stringify([bug.summary, bug.description, bug.type, [...(bug.labels ?? [])].sort()])).digest('hex').slice(0, 16);

export function skipReason(bug) {
  const isBug = /^(bug|баг|дефект)$/i.test(bug.type) || bug.labels.some((l) => l.toLowerCase() === 'bug');
  if (!isBug) return `не баг: тип ${bug.type || '—'}, метки «bug» нет`;
  const open = bug.status_category ? /^to do$/i.test(bug.status_category) : /^(to do|open|new|до виконання|к выполнению)$/i.test(bug.status);
  if (!open) return `статус ${bug.status}: не новый`;
  return null;
}

export function buildQueue({ force = [] } = {}) {
  const processed = readJson(paths.state, {});
  const files = existsSync(paths.bugs) ? readdirSync(paths.bugs).filter((f) => f.endsWith('.json')) : [];
  const queue = { new: [], skipped: [], processed: [] };
  for (const file of files.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const bug = readJson(join(paths.bugs, file));
    const base = { key: bug.key, summary: bug.summary };
    const reason = skipReason(bug);
    const done = processed[bug.key];
    if (reason) queue.skipped.push({ ...base, reason });
    else if (done && done.fingerprint === fingerprint(bug) && !force.includes(bug.key)) queue.processed.push({ ...base, verdict: done.verdict, processed_at: done.processed_at });
    else queue.new.push({ ...base, reason: done ? (force.includes(bug.key) ? 'повтор по просьбе' : 'описание изменили в Jira') : 'новый' });
  }
  writeJson(paths.queue, queue);
  return queue;
}

export function markProcessed(key, verdict) {
  const bug = readJson(join(paths.bugs, `${key}.json`));
  const state = readJson(paths.state, {});
  state[key] = { fingerprint: fingerprint(bug), jira_updated: bug.updated, processed_at: new Date().toISOString(), verdict };
  writeJson(paths.state, state);
}
