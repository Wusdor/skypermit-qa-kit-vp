// Снимок контракта: Markdown (03-api-contract.md) → JSON без следов форматирования.
// Детерминированный: одинаковый смысл документа даёт одинаковый снимок. Таблицы читаются
// по заголовкам колонок, порядок строк и ключей не важен, переносы и пробелы схлопываются.
// Всё, что не удалось разобрать как факт, остаётся в rules — построчно по предложениям,
// чтобы изменение текста не пропало молча.

const METHODS = 'GET|POST|PUT|PATCH|DELETE';

// --- текст -----------------------------------------------------------------

export function clean(text) {
  return text
    .replace(/[\u00a0\u2009\u202f\t]/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\\\|/g, '|')
    .replace(/\*\*|__/g, '')
    .replace(/(^|[\s("'-])[*_](\S(?:[^*_`]*\S)?)[*_](?=$|[\s.,;:!?)"'-])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export const codesIn = (text) =>
  [...text.matchAll(/`([1-5]\d\d)`/g)].map((m) => Number(m[1]));

const uniqSort = (list) => [...new Set(list)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const snake = (text) => clean(text).replace(/`/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function sentences(text) {
  return clean(text)
    .split(/(?<=[.!?:])\s+(?=["'(`⚠]*[A-ZА-ЯІЇЄ`])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// --- блоки Markdown ----------------------------------------------------------

function splitRow(line) {
  const cells = [];
  let cell = '';
  let inCode = false;
  const body = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') { cell += '\\|'; i++; continue; }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) { cells.push(clean(cell)); cell = ''; continue; }
    cell += ch;
  }
  cells.push(clean(cell));
  return cells;
}

const isDelimiter = (line) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes('-');

export function blocks(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push({ type: 'text', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*(\w*)/);
    if (fence) {
      flush();
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      out.push({ type: 'code', lang: fence[2].toLowerCase(), text: body.join('\n') });
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      flush();
      out.push({ type: 'heading', level: heading[1].length, text: clean(heading[2]) });
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && isDelimiter(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
      i--;
      out.push({ type: 'table', header, rows });
      continue;
    }
    if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) { flush(); continue; }
    const item = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/);
    if (item) {
      flush();
      out.push({ type: 'item', ordered: Boolean(item[2]), text: item[3] });
      // продолжение пункта на следующих строках
      while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[i + 1])) {
        out[out.length - 1].text += ` ${lines[++i].trim()}`;
      }
      continue;
    }
    para.push(line.replace(/^\s*>\s?/, ''));
  }
  flush();
  return out;
}

// --- факты --------------------------------------------------------------------

export function normPath(path) {
  return path
    .replace(/^\/api\/v\d+(?=\/)/, '')
    .replace(/\?.*$/, '')
    .replace(/\{\{?[^}]*\}?\}/g, '{id}')
    .replace(/[.,;:)]+$/, '')
    .replace(/(.)\/$/, '$1');
}

export function endpointsIn(text) {
  const found = [];
  const re = new RegExp(`\\b(${METHODS})\`?\\s+\`?(/[^\\s\`,;)|]*)`, 'g');
  for (const m of text.matchAll(re)) found.push(`${m[1]} ${m[2].replace(/\?.*$/, '').replace(/[.,;:]+$/, '')}`);
  return uniqSort(found);
}

// Кто может вызвать эндпоинт — по словам в «Purpose».
function accessOf(purpose, sectionHeader) {
  const roles = [];
  if (/\bself\b|owning operator/i.test(purpose)) roles.push('owner');
  if (/logged-in operator/i.test(purpose)) roles.push('operator');
  if (/\breviewer\b/i.test(purpose) || sectionHeader) roles.push('reviewer');
  return uniqSort(roles);
}

const FIELD = '`?([a-z][a-z0-9]*(?:_[a-z0-9]+)*)`?';
const LEAD = '(?:(?:a|an|the|new|now|also|field|fields|parameter|param)\\s+)*';
const STOP = new Set(['a', 'an', 'the', 'field', 'fields', 'body', 'in', 'on', 'for', 'to', 'by', 'and', 'or', 'filters', 'filter', 'if', 'when', 'as', 'with', 'level']);

// Поля запроса, названные в тексте: «required note», «`x` is required», «optional `x`», «filtered by `a`, `b`».
export function fieldsFromText(text) {
  const t = clean(text);
  const fields = {};
  const put = (name, required) => {
    const key = snake(name);
    if (!key || STOP.has(key)) return;
    if (fields[key] === undefined || required) fields[key] = required ? 'required' : 'optional';
  };
  // Прилагательное: «a required note», «optional `x`» — имя может быть и без кавычек.
  for (const [word, required] of [['(?:required|mandatory)', true], ['optional', false]]) {
    for (const m of t.matchAll(new RegExp(`\\b${word}\\s+${LEAD}${FIELD}((?:\\s*(?:,|and|\\+)\\s*\`[a-z0-9_]+\`)*)`, 'gi'))) {
      put(m[1], required);
      for (const extra of (m[2] ?? '').matchAll(/`([a-z0-9_]+)`/g)) put(extra[1], required);
    }
    for (const m of t.matchAll(new RegExp('`([a-z][a-z0-9_]*)`\\s*(?:field\\s*)?(?:\\(\\s*|,\\s*|is\\s+|are\\s+|-\\s*)?(?:now\\s+)?' + word, 'gi'))) put(m[1], required);
  }
  // Глагол: «requires a JSON body with a non-empty `x`» — только имена в кавычках до конца фразы.
  for (const m of t.matchAll(/\b(?:requires?|must (?:include|contain|send))\s+([^;.]*)/gi)) {
    for (const f of m[1].matchAll(/`([a-z][a-z0-9_]*)`/g)) put(f[1], true);
  }
  for (const m of t.matchAll(/filter(?:ed|able)?\s+by\s+([^;.()]*?)(?=\s+-\s|;|\.|\(|$)/gi)) {
    for (const f of m[1].split(/,|\band\b|\bor\b/)) {
      const name = f.match(/`([^`]+)`/)?.[1] ?? f;
      put(name, false);
    }
  }
  return fields;
}

// Поля ответа, названные в «Purpose»: «including derived currency status».
function responseFields(text) {
  const out = [];
  for (const m of clean(text).matchAll(/\bincluding\s+(?:the\s+)?(?:derived\s+)?([^().;]+)/gi)) {
    for (const f of m[1].split(/,|\band\b/)) if (snake(f)) out.push(snake(f));
  }
  return uniqSort(out);
}

const states = (text) => uniqSort([...text.matchAll(/`([A-Z][A-Z_]{2,})`/g)].map((m) => m[1]).filter((s) => !new RegExp(`^(${METHODS})$`).test(s)));
const column = (header, ...names) => header.findIndex((h) => names.some((n) => h.toLowerCase().replace(/`/g, '') === n));

export function snapshot(markdown, source = null) {
  const snap = {
    source,
    base_path: null,
    endpoints: {},
    statuses: {},
    objects: {},
    error_422: { fields: {}, example_keys: [], failing_gate_values: [] },
    gate_order: [],
    rules: [],
  };
  const path = []; // текущие заголовки
  const sectionEndpoints = {};
  const texts = [];
  let lastText = '';

  const addEndpoint = (key, data) => {
    const prev = snap.endpoints[key];
    if (!prev) { snap.endpoints[key] = data; return; }
    prev.number ??= data.number;
    prev.purpose = uniqSort([...prev.purpose, ...data.purpose]);
    for (const k of ['access', 'statuses', 'response_fields', 'states']) prev[k] = uniqSort([...prev[k], ...data[k]]);
    prev.request_fields = { ...prev.request_fields, ...data.request_fields };
  };

  for (const block of blocks(markdown)) {
    const section = path.filter(Boolean).at(-1) ?? '';
    if (block.type === 'heading') {
      path.length = block.level - 1;
      path[block.level - 1] = block.text;
      const header = block.text.match(/requires\s+`([^`]+)`/i)?.[1];
      if (header) sectionEndpoints[block.text] = { header, keys: [] };
      lastText = block.text;
      continue;
    }
    if (block.type === 'code') {
      if (block.lang === 'json' || /^\s*[{[]/.test(block.text)) {
        let value;
        try { value = JSON.parse(block.text); } catch { value = null; }
        if (value && typeof value === 'object') {
          const keys = uniqSort(Object.keys(value));
          if ('failing_gate' in value || /422/.test(section)) snap.error_422.example_keys = keys;
          else snap.objects[`example: ${section}`] = Object.fromEntries(keys.map((k) => [k, { required: null, text: '' }]));
          continue;
        }
      }
      texts.push({ section, text: block.text });
      continue;
    }
    if (block.type === 'table') {
      const { header, rows } = block;
      const iMethod = column(header, 'method', 'verb');
      const iPath = column(header, 'path', 'endpoint', 'url', 'route');
      const iStatus = column(header, 'status', 'code', 'status code');
      const iField = column(header, 'field', 'parameter', 'param', 'name');
      if (iMethod >= 0 && iPath >= 0) {
        const iNum = column(header, '#', 'no', 'no.', 'number', '№');
        const iPurpose = column(header, 'purpose', 'description', 'what it does');
        const reviewerHeader = sectionEndpoints[section]?.header ?? null;
        for (const row of rows) {
          const method = row[iMethod]?.replace(/`/g, '').toUpperCase();
          const p = row[iPath]?.replace(/`/g, '').replace(/^\/api\/v\d+(?=\/)/, '');
          if (!method || !p) continue;
          const key = `${method} ${p}`;
          const purpose = row[iPurpose] ?? '';
          const extra = header
            .map((h, i) => ([iNum, iMethod, iPath, iPurpose].includes(i) ? null : `${h}: ${row[i] ?? ''}`))
            .filter(Boolean);
          const all = [purpose, ...extra].join(' ');
          addEndpoint(key, {
            number: /^\d+$/.test(row[iNum] ?? '') ? Number(row[iNum]) : null,
            section,
            requires_header: reviewerHeader,
            access: accessOf(purpose, reviewerHeader),
            request_fields: fieldsFromText(all),
            response_fields: responseFields(purpose),
            states: states(all),
            statuses: uniqSort(codesIn(all)),
            purpose: [purpose, ...extra].filter(Boolean),
          });
          (sectionEndpoints[section] ??= { header: null, keys: [] }).keys.push(key);
        }
        continue;
      }
      if (iField >= 0) {
        const is422 = /422/.test(section);
        const iReq = column(header, 'required', 'required?', 'mandatory');
        const target = is422 ? snap.error_422.fields : (snap.objects[section] ??= {});
        for (const row of rows) {
          const name = row[iField].replace(/`/g, '').replace(/\s*\(.*\)$/, '').trim();
          const rest = header.map((h, i) => (i === iField || i === iReq ? null : row[i])).filter(Boolean).join(' - ');
          const flag = iReq >= 0 ? /^(yes|true|required|так|✅|✓|\+)/i.test(row[iReq]) : /\brequired\b/i.test(rest) ? true : /\boptional\b/i.test(rest) ? false : null;
          target[name] = { required: flag, text: rest };
          if (is422 && name === 'failing_gate') snap.error_422.failing_gate_values = states(rest);
        }
        continue;
      }
      if (iStatus >= 0) {
        for (const row of rows) {
          const code = row[iStatus].match(/\d{3}/)?.[0];
          if (code) snap.statuses[code] = header.map((h, i) => (i === iStatus ? null : clean(row[i] ?? ''))).filter((x) => x !== null).join(' | ');
        }
        continue;
      }
      // незнакомая таблица — каждая строка как правило, порядок строк не важен
      for (const row of rows) texts.push({ section, text: header.map((h, i) => `${h}: ${row[i] ?? ''}`).join('; ') });
      continue;
    }
    if (block.type === 'item' && block.ordered && /order/i.test(lastText)) {
      const gate = clean(block.text).match(/^`([A-Z_]+)`(?: gate)?$/)?.[1];
      if (gate) { snap.gate_order.push(gate); continue; }
    }
    if (block.type === 'text') lastText = block.text;
    texts.push({ section, text: block.text });
  }

  for (const { section, text } of texts) {
    const base = clean(text).match(/^Base path:\s*`([^`]+)`/i)?.[1];
    if (base) snap.base_path = base;
    for (const sentence of sentences(text)) {
      if (base && /^Base path:/i.test(sentence)) { const rest = sentence.replace(/^Base path:\s*`[^`]+`\.?\s*/i, ''); if (!rest) continue; }
      if (/^`[^`]+`\.?$/.test(sentence) && base) continue;
      snap.rules.push({ section, text: sentence });
    }
  }

  // Эндпоинты, которые есть только в тексте («`GET /pilots` … list»), — тоже часть контракта.
  for (const rule of snap.rules) {
    const mentioned = endpointsIn(rule.text).filter((e) => !e.includes('...'));
    rule.codes = uniqSort(codesIn(rule.text));
    const inSection = sectionEndpoints[rule.section]?.keys ?? [];
    rule.scope = mentioned.length ? mentioned : /\b(both|these|all)\b[^.]*\bendpoints?\b|^Return\b/i.test(rule.text) ? uniqSort(inSection) : [];
    for (const key of mentioned) {
      if (!snap.endpoints[key]) {
        snap.endpoints[key] = { number: null, section: rule.section, requires_header: null, access: [], request_fields: {}, response_fields: [], states: [], statuses: [], purpose: [], from_text: true };
      }
    }
  }
  snap.rules.sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  snap.endpoints = Object.fromEntries(Object.entries(snap.endpoints).sort(([a], [b]) => (a < b ? -1 : 1)));
  snap.statuses = Object.fromEntries(Object.entries(snap.statuses).sort(([a], [b]) => a - b));

  const tabled = Object.values(snap.endpoints).filter((e) => !e.from_text).length;
  if (tabled === 0) throw new Error(`${source ?? 'документ'}: не найдено ни одного эндпоинта в таблицах — это не контракт или изменился формат`);
  return snap;
}
