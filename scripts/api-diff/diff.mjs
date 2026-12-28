// Сравнение двух снимков и классификация. Правила — те же, что в скиле contract-change-rules.
// Классы: breaking, non-breaking. Шум сюда не доходит: снимок не хранит форматирование.
// Отдельно review — текст изменился, но скрипт не понял, меняет ли это контракт. Такое
// не прячем и не классифицируем: смотрит человек.

const arr = (x) => x ?? [];
const minus = (a, b) => arr(a).filter((x) => !arr(b).includes(x));
const words = (t) => new Set(t.toLowerCase().match(/[a-zа-яіїєґ0-9_/{}-]+/gi) ?? []);
export function similarity(a, b) {
  const A = words(a), B = words(b);
  if (!A.size && !B.size) return 1;
  const common = [...A].filter((w) => B.has(w)).length;
  return common / (A.size + B.size - common);
}
const mask = (t) => t.replace(/`[1-5]\d\d`/g, '`NNN`');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function diffSnapshots(a, b) {
  const changes = [];
  const review = [];
  const add = (kind, cls, where, before, after, extra = {}) =>
    changes.push({ id: '', kind, class: cls, where, before, after, endpoints: [], tokens: [], ...extra });

  if (a.base_path !== b.base_path) add('base_path', 'breaking', 'Base path', a.base_path, b.base_path, { tokens: [a.base_path, b.base_path], endpoints: Object.keys(a.endpoints) });

  // --- эндпоинты: сначала пары «тот же номер» и «тот же путь, другой метод» ---
  // Был в таблице, остался только в тексте («withdrawn: …») — удалён; наоборот — был и раньше.
  const alive = (k) => b.endpoints[k] && !(b.endpoints[k].from_text && !a.endpoints[k].from_text);
  const removed = Object.keys(a.endpoints).filter((k) => !alive(k));
  const added = minus(Object.keys(b.endpoints), Object.keys(a.endpoints));
  const pairs = Object.keys(a.endpoints).filter(alive).map((k) => [k, k]);
  for (const old of [...removed]) {
    const [oldMethod, oldPath] = old.split(' ');
    const A = a.endpoints[old];
    const next = added.find((n) => {
      const B = b.endpoints[n];
      const [method, path] = n.split(' ');
      const alike = similarity(A.purpose.join(' '), B.purpose.join(' ')) >= 0.5;
      return alike && ((A.number !== null && A.number === B.number) || (path === oldPath && method !== oldMethod));
    });
    if (!next) continue;
    add(next.split(' ')[1] === oldPath ? 'method_changed' : 'path_changed', 'breaking', old, old, next, { endpoints: [old], tokens: [oldPath, next.split(' ')[1]] });
    removed.splice(removed.indexOf(old), 1);
    added.splice(added.indexOf(next), 1);
    pairs.push([old, next]);
  }
  for (const k of removed) add('endpoint_removed', 'breaking', k, k, null, { endpoints: [k], tokens: [k.split(' ')[1]] });
  for (const k of added) add('endpoint_added', 'non-breaking', k, null, k, { new_endpoint: k, tokens: [k.split(' ')[1]] });

  for (const [ka, kb] of pairs) {
    const A = a.endpoints[ka], B = b.endpoints[kb];
    const at = { endpoints: [ka] };
    let explained = false;
    const put = (...args) => { explained = true; add(...args); };

    if (A.requires_header !== B.requires_header) put('header_changed', 'breaking', ka, A.requires_header, B.requires_header, { ...at, tokens: [A.requires_header, B.requires_header].filter(Boolean) });
    for (const role of minus(A.access, B.access)) put('access_narrowed', 'breaking', ka, `доступ: ${A.access.join(', ')}`, `доступ: ${B.access.join(', ') || 'не указан'}`, { ...at, tokens: [role] });
    for (const role of minus(B.access, A.access)) if (!minus(A.access, B.access).length) put('access_widened', 'non-breaking', ka, `доступ: ${A.access.join(', ') || 'не указан'}`, `доступ: ${B.access.join(', ')}`, { ...at, tokens: [role] });

    for (const [f, req] of Object.entries(B.request_fields)) {
      const was = A.request_fields[f];
      if (was === undefined) put(req === 'required' ? 'request_field_required_added' : 'request_field_optional_added', req === 'required' ? 'breaking' : 'non-breaking', `${ka} → ${f}`, null, `${f} (${req})`, { ...at, tokens: [f] });
      else if (was !== req) put(req === 'required' ? 'request_field_became_required' : 'request_field_became_optional', req === 'required' ? 'breaking' : 'non-breaking', `${ka} → ${f}`, `${f} (${was})`, `${f} (${req})`, { ...at, tokens: [f] });
    }
    for (const f of minus(Object.keys(A.request_fields), Object.keys(B.request_fields))) put('request_field_removed', 'breaking', `${ka} → ${f}`, `${f} (${A.request_fields[f]})`, null, { ...at, tokens: [f] });

    for (const f of minus(A.response_fields, B.response_fields)) put('response_field_removed', 'breaking', `${ka} → ${f}`, f, null, { ...at, tokens: [f] });
    for (const f of minus(B.response_fields, A.response_fields)) put('response_field_added', 'non-breaking', `${ka} → ${f}`, null, f, { ...at, tokens: [f] });

    // Код ошибки за отсутствие нового обязательного поля — следствие этого поля, а не отдельное изменение.
    const newField = changes.find((c) => c.endpoints[0] === ka && /^request_field_(required_added|became_required)$/.test(c.kind));
    const gone = minus(A.statuses, B.statuses);
    if (newField && !gone.length && minus(B.statuses, A.statuses).every((c) => c === 400 || c === 422) && B.statuses.length > A.statuses.length) {
      newField.after += `; без поля — ${minus(B.statuses, A.statuses).join(', ')}`;
    } else if (!same(A.statuses, B.statuses)) {
      put('status_changed', gone.length ? 'breaking' : 'non-breaking', ka, A.statuses.join(', ') || null, B.statuses.join(', ') || null, { ...at, old_codes: gone, tokens: [...gone, ...minus(B.statuses, A.statuses)].map(String) });
    }
    if (!same(A.states, B.states)) put('result_state_changed', 'breaking', ka, A.states.join(', ') || null, B.states.join(', ') || null, { ...at, tokens: [...minus(A.states, B.states), ...minus(B.states, A.states)] });

    if (!explained && !same(A.purpose, B.purpose)) review.push({ section: A.section, before: minus(A.purpose, B.purpose).join(' / ') || null, after: minus(B.purpose, A.purpose).join(' / ') || null, where: ka, scope: [ka] });
    if (A.number !== B.number) review.push({ section: A.section, before: `№ ${A.number ?? '—'}`, after: `№ ${B.number ?? '—'}`, where: `${ka}: номер в таблице (кейсы ссылаются на номера)`, scope: [ka] });
  }

  // --- поля: тело 422 и прочие описанные объекты ---
  const compareFields = (where, A, B, scope422) => {
    const gone = minus(Object.keys(A), Object.keys(B));
    const fresh = minus(Object.keys(B), Object.keys(A));
    for (const f of [...gone]) {
      const next = fresh.find((n) => A[f].text && B[n].text && similarity(A[f].text, B[n].text) >= 0.6);
      if (!next) continue;
      add('response_field_renamed', 'breaking', `${where} → ${f}`, f, next, { global: scope422, tokens: [f, next] });
      gone.splice(gone.indexOf(f), 1);
      fresh.splice(fresh.indexOf(next), 1);
    }
    for (const f of gone) add('response_field_removed', 'breaking', `${where} → ${f}`, f, null, { global: scope422, tokens: [f] });
    for (const f of fresh) {
      const request = /request|запрос/i.test(where);
      const required = request && B[f].required === true;
      add(request ? (required ? 'request_field_required_added' : 'request_field_optional_added') : 'response_field_added', required ? 'breaking' : 'non-breaking', `${where} → ${f}`, null, f, { global: scope422, tokens: [f] });
    }
    for (const f of Object.keys(A).filter((k) => B[k])) {
      if (A[f].required !== B[f].required && B[f].required === true) add('request_field_became_required', 'breaking', `${where} → ${f}`, `${f} (optional)`, `${f} (required)`, { tokens: [f] });
      else if (A[f].text !== B[f].text) review.push({ section: where, where: `${where} → ${f}`, before: A[f].text, after: B[f].text, scope: [], field: f });
    }
  };
  const with422 = (e) => {
    const out = { ...e.fields };
    for (const k of e.example_keys) out[k] ??= { required: null, text: '' };
    return out;
  };
  compareFields('Тело 422', with422(a.error_422), with422(b.error_422), true);
  for (const name of new Set([...Object.keys(a.objects), ...Object.keys(b.objects)])) compareFields(name, a.objects[name] ?? {}, b.objects[name] ?? {}, false);

  const gatesGone = minus(a.error_422.failing_gate_values, b.error_422.failing_gate_values);
  const gatesNew = minus(b.error_422.failing_gate_values, a.error_422.failing_gate_values);
  if (gatesGone.length || gatesNew.length) add('enum_changed', 'breaking', 'Тело 422 → failing_gate', a.error_422.failing_gate_values.join(', '), b.error_422.failing_gate_values.join(', '), { global: true, tokens: [...gatesGone, ...gatesNew] });
  if (!same(a.gate_order, b.gate_order) && !(gatesGone.length || gatesNew.length)) add('gate_order_changed', 'breaking', 'Порядок гейтов', a.gate_order.join(' → '), b.gate_order.join(' → '), { endpoints: Object.keys(a.endpoints).filter((k) => /\/(submit|validate)$/.test(k)), tokens: ['failing_gate'] });

  // --- таблица статусов ---
  for (const c of minus(Object.keys(a.statuses), Object.keys(b.statuses))) add('status_removed', 'breaking', `Коды ответов → ${c}`, `${c}: ${a.statuses[c]}`, null, { old_codes: [Number(c)], global: true, tokens: [c] });
  for (const c of minus(Object.keys(b.statuses), Object.keys(a.statuses))) add('status_added', 'non-breaking', `Коды ответов → ${c}`, null, `${c}: ${b.statuses[c]}`, { tokens: [c] });
  for (const c of Object.keys(a.statuses)) if (b.statuses[c] && a.statuses[c] !== b.statuses[c]) review.push({ section: 'Error semantics', where: `Коды ответов → ${c}`, before: a.statuses[c], after: b.statuses[c], scope: [] });

  // --- предложения ---
  const count = (rules) => rules.reduce((m, r) => m.set(r.text, (m.get(r.text) ?? 0) + 1), new Map());
  const left = (from, other) => { const m = count(other); return from.filter((r) => { const n = m.get(r.text) ?? 0; if (n) m.set(r.text, n - 1); return !n; }); };
  let ra = left(a.rules, b.rules);
  let rb = left(b.rules, a.rules);
  const codeChange = (x, y) => add('status_changed', 'breaking', x.scope.length ? x.scope.join(', ') : x.section, x.text, y.text, { endpoints: x.scope, global: !x.scope.length, old_codes: minus(x.codes, y.codes), tokens: [...minus(x.codes, y.codes), ...minus(y.codes, x.codes)].map(String) });
  const pair = (test, act) => {
    for (const x of [...ra]) {
      const best = rb.map((y) => [test(x, y), y]).filter(([s]) => s > 0).sort((p, q) => q[0] - p[0])[0]?.[1];
      if (!best) continue;
      act(x, best);
      ra = ra.filter((r) => r !== x);
      rb = rb.filter((r) => r !== best);
    }
  };
  pair((x, y) => (x.codes.length && mask(x.text) === mask(y.text) ? 1 : 0), codeChange);
  pair((x, y) => { const s = similarity(mask(x.text), mask(y.text)); return s >= 0.5 ? s : 0; }, (x, y) => {
    if (minus(x.codes, y.codes).length && y.codes.length) codeChange(x, y);
    else review.push({ section: x.section, where: x.section, before: x.text, after: y.text, scope: x.scope });
  });
  for (const x of ra) review.push({ section: x.section, where: x.section, before: x.text, after: null, scope: x.scope });
  for (const y of rb) review.push({ section: y.section, where: y.section, before: null, after: y.text, scope: y.scope });

  // Текст, который лишь пересказывает уже найденное изменение, помечаем ссылкой на него.
  const order = { breaking: 0, 'non-breaking': 1 };
  changes.sort((x, y) => order[x.class] - order[y.class] || (x.where < y.where ? -1 : x.where > y.where ? 1 : x.kind < y.kind ? -1 : 1));
  changes.forEach((c, i) => { c.id = `C${i + 1}`; });
  for (const r of review) {
    const A = words(r.before ?? ''), B = words(r.after ?? '');
    const delta = [...minus([...A], [...B]), ...minus([...B], [...A])].join(' ');
    // Обычное слово («reason») считаем именем, только если в тексте оно в кавычках кода.
    const raw = `${r.before ?? ''} ${r.after ?? ''}`;
    const hit = changes.filter((c) => c.tokens.some((t) => t && t.length > 2 && delta.includes(String(t).toLowerCase()) && (!/^[a-z]+$/.test(t) || raw.includes(`\`${t}\``))));
    const numbers = Object.fromEntries(Object.entries(a.endpoints).map(([k, e]) => [k, e.number]));
    const byNumber = changes.filter((c) => c.endpoints.some((k) => numbers[k] && new RegExp(`\\b(?:endpoint|number) ${numbers[k]}\\b`, 'i').test(`${r.before ?? ''} ${r.after ?? ''}`)));
    const bySection = changes.filter((c) => /422/.test(r.section ?? '') && c.where.startsWith('Тело 422'));
    r.related = [...new Set([...hit, ...byNumber, ...bySection].map((c) => c.id))].sort();
  }
  return { changes, review };
}
