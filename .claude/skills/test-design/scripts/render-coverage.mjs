#!/usr/bin/env node
// render-coverage.mjs — рисует <имя>.coverage.html по <имя>.design.json (скил test-design).
// Только Node, без зависимостей и без AI. Страница показывает то, что есть в JSON, и ничего не дописывает.
//
// Использование:
//   node render-coverage.mjs <имя>.design.json [...ещё файлы] [--out <папка>] [--spec <файл спеки>]
//
// Куда пишет: рядом с JSON (<имя>.coverage.html) или в --out.
// Спека: поле spec из JSON (абсолютный путь, иначе от текущей папки, затем от папки JSON); --spec переопределяет
//   поле (только при одном входном файле).
// Проверка цитат: каждая цитата {line, text} ищется в файле спеки посимвольно, начиная со строки line
//   (многострочная — с \n; CRLF в файле приводится к LF). Цитата должна начинаться на строке line.
// Числовая линия: одна на параметр (группировка по точному parameter); на ней все границы параметра, области между
//   границами — EP-классы этого же parameter (по числу в representative).
// Структура: у каждого BV должен быть хотя бы один EP с тем же parameter, иначе «structure: <BV-ID> без EP-классов».
// Код выхода: 0 — всё в порядке; 1 — есть ненайденные цитаты или BV без EP; 2 — ошибка запуска или чтения файла.

import fs from 'node:fs';
import path from 'node:path';

// ───────────── аргументы ─────────────

const USAGE =
  'Использование: node render-coverage.mjs <имя>.design.json [...] [--out <папка>] [--spec <файл спеки>]';

function parseArgs(argv) {
  const a = { inputs: [], out: null, spec: null };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--out' || t === '--spec') {
      const v = argv[++i];
      if (v === undefined) fail(`${t} требует значение`);
      a[t.slice(2)] = v;
    } else if (t === '-h' || t === '--help') {
      console.log(USAGE);
      process.exit(0);
    } else if (t.startsWith('--')) {
      fail(`неизвестный флаг ${t}`);
    } else a.inputs.push(t);
  }
  if (!a.inputs.length) fail('не указан файл *.design.json');
  if (a.spec && a.inputs.length > 1) fail('--spec допустим только при одном входном файле');
  return a;
}

function fail(msg) {
  console.error(`render-coverage: ${msg}\n${USAGE}`);
  process.exit(2);
}

// ───────────── утилиты ─────────────

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const quoteKey = (q) => `${q.line}\u0000${q.text}`;
// Параметр группируется по точному значению (без нормализации регистра и без сопоставления по префиксу).
const pkey = (p) => String(p ?? '').trim();

// BV-параметры, у которых нет ни одного EP с тем же parameter.
function bvWithoutEp(d) {
  const epParams = new Set(arr(d.equivalence_classes).map((e) => pkey(e.parameter)));
  return arr(d.boundary_values).filter((b) => !epParams.has(pkey(b.parameter)));
}

// ───────────── цитаты ─────────────

// Все цитаты из JSON: {line, text, owners: [{id, role}]}, без повторов по (line, text).
function collectQuotes(d) {
  const map = new Map();
  const add = (q, id, role) => {
    if (!q || typeof q.text !== 'string') return;
    const k = quoteKey(q);
    if (!map.has(k)) map.set(k, { line: q.line, text: q.text, owners: [] });
    const o = map.get(k).owners;
    if (!o.some((x) => x.id === id && x.role === role)) o.push({ id, role });
  };
  const withResp = (el) => {
    add(el.quote, el.id, 'цитата');
    add(el.condition?.quote, el.id, 'condition');
    for (const r of arr(el.response)) add(r?.quote, el.id, 'response');
  };
  arr(d.equivalence_classes).forEach(withResp);
  arr(d.boundary_values).forEach(withResp);
  const st = d.state_transitions || {};
  arr(st.creations).forEach(withResp);
  arr(st.matrix).forEach(withResp);
  for (const u of arr(d.unknowns)) for (const q of arr(u.quotes)) add(q, u.id, u.kind === 'conflict' ? 'conflict' : 'unknown');
  return [...map.values()];
}

function loadSpec(specPath) {
  return fs.readFileSync(specPath, 'utf8').replace(/\r\n/g, '\n');
}

// Проверка одной цитаты: начинается ли text на строке line.
function checkQuote(spec, lineStarts, q) {
  const { line, text } = q;
  if (!Number.isInteger(line) || line < 1 || line > lineStarts.length) {
    return { ok: false, why: `строки ${line} нет в файле (всего ${lineStarts.length})` };
  }
  if (!text) return { ok: false, why: 'пустая цитата' };
  const start = lineStarts[line - 1];
  const end = line < lineStarts.length ? lineStarts[line] - 1 : spec.length; // позиция \n этой строки
  const idx = spec.indexOf(text, start);
  if (idx !== -1 && idx <= end) return { ok: true };
  const anywhere = spec.indexOf(text);
  if (anywhere !== -1) {
    const at = lineStarts.findLastIndex((s) => s <= anywhere) + 1;
    return { ok: false, why: `текст есть в файле, но начинается на строке ${at}, а не ${line}` };
  }
  return { ok: false, why: 'текст в файле не найден посимвольно' };
}

// ───────────── числа для числовой линии ─────────────

const TIME_UNITS = [
  [/^(мин|min)/i, 1],
  [/^(час|ч$|h$|hr|hour)/i, 60],
  [/^(сек|sec|с$|s$)/i, 1 / 60],
  [/^(дн|день|дня|сут|day)/i, 1440],
];
const timeFactor = (w) => TIME_UNITS.find(([re]) => re.test(w))?.[1] ?? null;

// «2 ч 1 мин» → {v:121, time:true}; «16 years» → {v:16, time:false, unit:'years'}; нет числа → null.
function parseNum(str) {
  const s = String(str ?? '');
  if (/\d:\d/.test(s)) return null; // время суток/отношение — не величина на оси
  const pairs = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*([^\d\s,;.()=+\-–—/:]*)/gu)].map((m) => ({
    n: Number(m[1].replace(',', '.')),
    w: m[2],
    f: timeFactor(m[2]),
  }));
  if (!pairs.length) return null;
  if (pairs.every((p) => p.f !== null)) return { v: pairs.reduce((a, p) => a + p.n * p.f, 0), time: true, unit: 'мин' };
  return { v: pairs[0].n, time: false, unit: pairs[0].w };
}

const expCls = (e) => (e === 'valid' || e === 'invalid' ? e : 'unknown');
const validCls = (v) => (v === true ? 'valid' : v === false ? 'invalid' : 'unknown');
const EXP_LABEL = { valid: 'valid', invalid: 'invalid', unknown: 'unknown' };

// Группы BV по параметру; группа числовая, если все значения всех её BV разобрались и одного рода.
function groupBoundaries(d) {
  const groups = new Map();
  for (const b of arr(d.boundary_values)) {
    const k = pkey(b.parameter);
    if (!groups.has(k)) groups.set(k, { parameter: b.parameter, bvs: [] });
    groups.get(k).bvs.push(b);
  }
  for (const g of groups.values()) {
    const parsed = g.bvs.map((b) => arr(b.values).map((v) => parseNum(v.value)));
    const flat = parsed.flat();
    const kinds = new Set(flat.map((p) => p && p.time));
    g.numeric = flat.length > 0 && flat.every(Boolean) && kinds.size === 1;
    if (g.numeric) {
      g.time = flat[0].time;
      g.unit = flat[0].unit;
      g.pts = g.bvs.map((b, i) => arr(b.values).map((v, j) => ({ ...v, n: parsed[i][j].v })));
    }
  }
  return [...groups.values()];
}

// ───────────── SVG числовой линии ─────────────

const W = 920, PAD_X = 50, TOP = 62, BAR_H = 30, H = 150;

// valid — круг, invalid — квадрат, unknown — ромб: статус читается и без цвета.
function shape(cls, x, y, title, r = 6) {
  const t = `<title>${esc(title)}</title>`;
  if (cls === 'valid') return `<circle class="pt ${cls}" cx="${x}" cy="${y}" r="${r}">${t}</circle>`;
  if (cls === 'invalid') return `<rect class="pt ${cls}" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}">${t}</rect>`;
  return `<polygon class="pt ${cls}" points="${x},${y - r - 1} ${x + r + 1},${y} ${x},${y + r + 1} ${x - r - 1},${y}">${t}</polygon>`;
}

function numberLineSvg(g, eps) {
  const allPts = g.pts.flat();
  const lo0 = Math.min(...allPts.map((p) => p.n));
  const hi0 = Math.max(...allPts.map((p) => p.n));
  const span = hi0 - lo0 || Math.max(Math.abs(hi0), 1);
  const lo = lo0 - span * 0.25, hi = hi0 + span * 0.25;
  const x = (n) => PAD_X + ((n - lo) / (hi - lo)) * (W - 2 * PAD_X);

  // Границы — средние значения троек; ими делится ось на классы без пропусков.
  const bounds = g.bvs
    .map((b, i) => {
      const sorted = [...g.pts[i]].sort((a, c) => a.n - c.n);
      const mid = arr(b.values).length === 3 ? g.pts[i][1] : sorted[Math.floor(sorted.length / 2)];
      return { n: mid.n, bv: b, label: mid.value };
    })
    .sort((a, c) => a.n - c.n);
  const cuts = [...new Set(bounds.map((b) => b.n))];
  const edges = [lo, ...cuts, hi];

  // EP группы: по параметру и по числовому «representative».
  const gk = pkey(g.parameter);
  const groupEps = arr(eps).filter((e) => pkey(e.parameter) === gk);
  const placed = new Set();
  const segs = edges.slice(0, -1).map((a, i) => {
    const b = edges[i + 1];
    const inSeg = groupEps.filter((e) => {
      const r = parseNum(e.representative);
      if (!r || r.time !== g.time) return false;
      return (r.v >= a && r.v < b) || (i === edges.length - 2 && r.v >= b);
    });
    inSeg.forEach((e) => placed.add(e.id));
    return { a, b, eps: inSeg };
  });
  const unplaced = groupEps.filter((e) => !placed.has(e.id));

  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Числовая линия: ${esc(g.parameter)}">`;
  segs.forEach((sg) => {
    const x1 = Math.max(x(sg.a), PAD_X), x2 = Math.min(x(sg.b), W - PAD_X);
    const cls = sg.eps.length ? (new Set(sg.eps.map((e) => validCls(e.valid))).size === 1 ? validCls(sg.eps[0].valid) : 'unknown') : 'none';
    const label = sg.eps.length ? sg.eps.map((e) => e.id).join(', ') : 'класс не задан';
    s += `<rect class="seg ${cls}" x="${x1}" y="${TOP}" width="${Math.max(x2 - x1, 0)}" height="${BAR_H}"><title>${esc(sg.eps.map((e) => `${e.id}: ${e.class}`).join('\n') || 'в JSON нет класса с представителем в этом отрезке')}</title></rect>`;
    s += `<text class="seglabel" x="${(x1 + x2) / 2}" y="${TOP + BAR_H / 2 + 4}" text-anchor="middle">${esc(label)}</text>`;
  });
  bounds.forEach((b, i) => {
    const bx = x(b.n);
    const up = i % 2 === 0;
    const incl = b.bv.inclusive === true ? 'включена' : b.bv.inclusive === false ? 'не включена' : 'включённость не определена';
    s += `<line class="tick" x1="${bx}" x2="${bx}" y1="${TOP - (up ? 28 : 6)}" y2="${TOP + BAR_H + (up ? 0 : 22)}"/>`;
    const ty = up ? TOP - 32 : TOP + BAR_H + 36;
    s += `<text class="tl" x="${bx}" y="${ty}" text-anchor="middle">${esc(b.bv.id)} · ${esc(b.label)}</text>`;
    s += `<text class="tl2" x="${bx}" y="${ty + 12}" text-anchor="middle">${esc(incl)}</text>`;
  });
  const cy = TOP + BAR_H / 2;
  g.pts.forEach((row) => row.forEach((p) => (s += shape(expCls(p.expected), x(p.n), cy, `${p.value} — ${p.expected}`))));
  return { svg: `${s}</svg>`, unplaced };
}

function zoomStrip(bv) {
  const incl = bv.inclusive === true ? 'граница включена' : bv.inclusive === false ? 'граница не включена' : 'включённость не определена';
  const cells = arr(bv.values)
    .map((v, i) => {
      const cls = expCls(v.expected);
      return `<div class="zp ${cls}${i === 1 ? ' mid' : ''}"><span class="glyph ${cls}">${cls === 'valid' ? '●' : cls === 'invalid' ? '■' : '◆'}</span><span class="zv">${esc(v.value)}</span><span class="ze">${esc(EXP_LABEL[cls])}</span></div>`;
    })
    .join('');
  // response: «name: status» для значения поля ответа, иначе просто status.
  const resp = arr(bv.response).filter((r) => r?.status != null).map((r) => (r.name ? `${r.name}: ${r.status}` : r.status));
  const respLine = resp.length ? `<div class="small">ответ при нарушении: ${esc(resp.join(' / '))}</div>` : '';
  return `<div class="zoom"><div class="zh"><b>${esc(bv.id)}</b> ${esc(bv.boundary)} <span class="muted">· ${esc(incl)} · шаг: ${esc(bv.step ?? 'не указан')}</span></div><div class="zrow">${cells}</div>${respLine}</div>`;
}

function boundariesSection(d) {
  const groups = groupBoundaries(d);
  if (!groups.length && !arr(d.equivalence_classes).length) return '<p class="muted">В JSON нет EP и BV.</p>';
  let h = '';
  for (const g of groups) {
    h += `<div class="card"><h3>${esc(g.parameter)}</h3>`;
    if (g.numeric) {
      const { svg, unplaced } = numberLineSvg(g, d.equivalence_classes);
      h += `<div class="muted small">ось${g.time ? ' в минутах' : g.unit ? ` в «${esc(g.unit)}»` : ''}; точки стоят на своих местах, поэтому соседние сливаются — их разбор ниже</div>${svg}`;
      if (unplaced.length)
        h += `<div class="small muted">EP без числового представителя на оси: ${unplaced.map((e) => `<span class="chip ${validCls(e.valid)}">${esc(e.id)} ${esc(e.class)}</span>`).join(' ')}</div>`;
    } else {
      h += `<div class="small muted">нечисловой параметр: линия не строится, значения ниже</div>`;
    }
    h += g.bvs.map(zoomStrip).join('') + '</div>';
  }
  // EP, чей параметр не попал ни в одну группу BV.
  const covered = (e) => groups.some((g) => pkey(g.parameter) === pkey(e.parameter));
  const rest = arr(d.equivalence_classes).filter((e) => !covered(e));
  if (rest.length) {
    h += `<div class="card"><h3>Классы эквивалентности без границ</h3><table class="t"><tr><th>ID</th><th>Параметр</th><th>Класс</th><th>valid</th><th>Представитель</th></tr>`;
    h += rest.map((e) => `<tr><td>${esc(e.id)}</td><td>${esc(e.parameter)}</td><td>${esc(e.class)}</td><td><span class="chip ${validCls(e.valid)}">${esc(String(e.valid))}</span></td><td>${esc(e.representative)}</td></tr>`).join('');
    h += '</table></div>';
  }
  return h;
}

// ───────────── состояние × действие ─────────────

function stSection(d) {
  const st = d.state_transitions;
  if (!st) return '<p class="muted">В JSON нет state_transitions.</p>';
  if (st.not_applicable !== undefined)
    return `<div class="banner">ST не применимо: ${esc(st.not_applicable)}</div>`;

  const unknownsFor = (id) => arr(d.unknowns).filter((u) => arr(u.affects).includes(id));
  let h = '';
  const creations = arr(st.creations);
  if (creations.length) {
    h += `<div class="creations"><span class="ch">Создание</span>${creations
      .map((c) => `<span class="cr" title="${esc(c.id)}">${esc(c.action)}: ${esc(c.from ?? '—')} → <b>${esc(c.to)}</b> <span class="muted">${esc(c.id)}</span></span>`)
      .join('')}</div>`;
  }
  const states = arr(st.states), actions = arr(st.actions), matrix = arr(st.matrix);
  const cell = new Map(matrix.map((m) => [`${m.from}\u0000${m.action}`, m]));
  h += `<div class="scroll"><table class="t st"><tr><th>состояние ↓ / действие →</th>${actions.map((a) => `<th>${esc(a)}</th>`).join('')}</tr>`;
  for (const s of states) {
    h += `<tr><th>${esc(s)}</th>`;
    for (const a of actions) {
      const m = cell.get(`${s}\u0000${a}`);
      if (!m) { h += '<td class="none">нет клетки</td>'; continue; }
      const us = unknownsFor(m.id);
      const badges = us.map((u) => `<span class="ub ${u.kind === 'conflict' ? 'conflict' : ''}" title="${esc(u.question)}">${esc(u.id)}</span>`).join('');
      let body;
      // response: «name: status» для значения поля ответа, иначе просто status.
      const codes = arr(m.response).filter((r) => r?.status != null).map((r) => (r.name ? `${r.name}: ${r.status}` : r.status));
      if (m.result === 'legal') {
        body = `→ <b>${esc(m.to)}</b>`;
        if (m.condition?.text) body += `<div class="cond small" title="строка ${esc(m.condition.quote?.line)}">если: ${esc(m.condition.text)}</div>`;
        if (codes.length) body += `<div class="small">${esc(codes.join(' / '))}</div>`;
      } else if (m.result === 'illegal') {
        body = codes.length ? esc(codes.join(' / ')) : 'illegal';
      } else body = us.length ? '' : '?';
      h += `<td class="${m.result === 'legal' || m.result === 'illegal' ? m.result : 'unknown'}" title="${esc(m.id)}">${body}${badges}<span class="cid">${esc(m.id)}</span></td>`;
    }
    h += '</tr>';
  }
  h += '</table></div>';
  h += `<div class="small muted">legal — целевое состояние · illegal — код из response · unknown — вопрос U-NN · ${states.length} × ${actions.length} = ${states.length * actions.length} клеток, в JSON ${matrix.length}</div>`;
  return h;
}

// ───────────── цитаты → элемент → тест ─────────────

function quotesSection(d, quotes, results) {
  const testsFor = (id) => arr(d.tests).filter((t) => arr(t.covers).includes(id)).map((t) => t.id);
  let h = `<div class="scroll"><table class="t q"><tr><th>Строка</th><th>Цитата</th><th>Элементы</th><th>Тесты</th><th>Проверка</th></tr>`;
  quotes.forEach((q, i) => {
    const r = results[i];
    const tests = [...new Set(q.owners.filter((o) => !/^U-/.test(o.id)).flatMap((o) => testsFor(o.id)))];
    h += `<tr class="${r.ok ? '' : 'bad'}"><td>${esc(q.line)}</td><td><pre>${esc(q.text)}</pre></td>`;
    h += `<td>${q.owners.map((o) => `<span class="chip ${o.role === 'conflict' ? 'conflict' : ''}" title="${esc(o.role)}">${esc(o.id)}${o.role === 'response' ? ' · response' : ''}</span>`).join(' ')}</td>`;
    h += `<td>${tests.length ? tests.map((t) => `<span class="chip">${esc(t)}</span>`).join(' ') : '<span class="muted">—</span>'}</td>`;
    h += `<td>${r.ok ? '<span class="okmark">найдена</span>' : `<b class="notfound">не найдена</b><div class="small">${esc(r.why)}</div>`}</td></tr>`;
  });
  return h + '</table></div>';
}

function unknownsSection(d, qIndex) {
  const us = arr(d.unknowns);
  if (!us.length) return '<p class="muted">unknowns пуст.</p>';
  return us
    .map((u) => {
      const conflict = u.kind === 'conflict';
      const quotes = arr(u.quotes)
        .map((q) => {
          const r = qIndex.get(quoteKey(q));
          return `<div class="uq ${r && !r.ok ? 'bad' : ''}"><span class="muted">строка ${esc(q.line)}</span><pre>${esc(q.text)}</pre>${r && !r.ok ? `<div class="small notfound">не найдена: ${esc(r.why)}</div>` : ''}</div>`;
        })
        .join('');
      return `<div class="unk ${conflict ? 'conflict' : ''}"><div class="uh"><b>${esc(u.id)}</b>${conflict ? ' <span class="chip conflict">conflict</span>' : u.kind ? ` <span class="chip">${esc(u.kind)}</span>` : ''} ${esc(u.question)}</div>${quotes}<div class="small muted">затрагивает: ${arr(u.affects).map(esc).join(', ') || '—'}</div></div>`;
    })
    .join('');
}

// ───────────── страница ─────────────

const CSS = `
:root{--bg:#fff;--fg:#1f2328;--mut:#656d76;--line:#d0d7de;--card:#f6f8fa;--valid:#1a7f37;--validbg:#dafbe1;--invalid:#cf222e;--invalidbg:#ffebe9;--unk:#9a6700;--unkbg:#fff8c5;--conf:#8250df;--confbg:#fbefff;--none:#8c959f}
@media(prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--mut:#8d96a0;--line:#30363d;--card:#161b22;--valid:#3fb950;--validbg:#12261e;--invalid:#f85149;--invalidbg:#2d1215;--unk:#d29922;--unkbg:#2b2110;--conf:#bc8cff;--confbg:#251a36;--none:#6e7681}}
*{box-sizing:border-box}body{margin:0;padding:24px;background:var(--bg);color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:1100px;margin:auto}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:32px 0 10px;padding-bottom:4px;border-bottom:1px solid var(--line)}h3{font-size:14px;margin:0 0 6px}
.muted{color:var(--mut)}.small{font-size:12px}pre{margin:0;white-space:pre-wrap;word-break:break-word;font:12px/1.4 ui-monospace,Menlo,monospace}
.card{border:1px solid var(--line);background:var(--card);border-radius:8px;padding:12px 14px;margin:10px 0}
.stats{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.stats span{border:1px solid var(--line);border-radius:6px;padding:2px 8px;background:var(--card)}
.chip{display:inline-block;border:1px solid var(--line);border-radius:10px;padding:0 7px;font-size:12px;background:var(--bg);margin:1px 0}
.chip.valid{border-color:var(--valid);color:var(--valid)}.chip.invalid{border-color:var(--invalid);color:var(--invalid)}.chip.unknown{border-color:var(--unk);color:var(--unk)}.chip.conflict{border-color:var(--conf);color:var(--conf);font-weight:600}
svg{width:100%;height:auto;display:block}.seg{stroke:var(--line)}.seg.valid{fill:var(--validbg)}.seg.invalid{fill:var(--invalidbg)}.seg.unknown{fill:var(--unkbg)}.seg.none{fill:var(--card);stroke-dasharray:4 3}
.seglabel{font-size:11px;fill:var(--mut)}.tick{stroke:var(--fg);stroke-width:1}.tl{font-size:11px;fill:var(--fg);font-weight:600}.tl2{font-size:10px;fill:var(--mut)}
.pt{stroke:var(--bg);stroke-width:1.5}.pt.valid{fill:var(--valid)}.pt.invalid{fill:var(--invalid)}.pt.unknown{fill:var(--unk)}
.zoom{margin-top:10px}.zh{margin-bottom:4px}.zrow{display:flex;gap:8px;flex-wrap:wrap}
.zp{flex:1 1 200px;border:1px solid var(--line);border-radius:6px;padding:6px 8px;background:var(--bg);display:flex;flex-direction:column}
.zp.valid{border-color:var(--valid)}.zp.invalid{border-color:var(--invalid)}.zp.unknown{border-color:var(--unk)}.zp.mid{border-width:2px}
.glyph.valid{color:var(--valid)}.glyph.invalid{color:var(--invalid)}.glyph.unknown{color:var(--unk)}.ze{font-size:12px;color:var(--mut)}
.scroll{overflow-x:auto}table.t{border-collapse:collapse;width:100%}.t th,.t td{border:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}.t th{background:var(--card);font-weight:600}
.st td{min-width:92px;position:relative;padding-bottom:16px}.st td.legal{background:var(--validbg)}.st td.illegal{background:var(--invalidbg)}.st td.unknown{background:var(--unkbg)}.st td.none{color:var(--mut);font-style:italic}
.cond{color:var(--mut);margin-top:2px}.cid{position:absolute;right:4px;bottom:1px;font-size:10px;color:var(--mut)}.ub{display:inline-block;border:1px solid var(--unk);color:var(--unk);border-radius:8px;padding:0 5px;font-size:11px;margin-right:3px}.ub.conflict{border-color:var(--conf);color:var(--conf);font-weight:600}
.creations{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px}.ch{font-weight:600}.cr{border:1px dashed var(--line);border-radius:6px;padding:3px 8px;background:var(--card)}
.banner{border:1px solid var(--unk);background:var(--unkbg);border-radius:6px;padding:8px 12px}
tr.bad td{background:var(--invalidbg)}.notfound{color:var(--invalid)}.okmark{color:var(--valid)}
.unk{border:1px solid var(--line);border-left:4px solid var(--unk);border-radius:6px;padding:8px 12px;margin:8px 0;background:var(--card)}.unk.conflict{border-left-color:var(--conf);background:var(--confbg)}
.uq{margin:6px 0 0;padding:4px 8px;border-left:2px solid var(--line)}.uq.bad{border-left-color:var(--invalid);background:var(--invalidbg)}
`;

function renderPage(d, name, quotes, results, specPath) {
  const qIndex = new Map(quotes.map((q, i) => [quoteKey(q), results[i]]));
  const ok = results.filter((r) => r.ok).length;
  const st = d.state_transitions || {};
  const cells = arr(st.matrix).length;
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Покрытие тест-дизайна — ${esc(name)}</title><style>${CSS}</style></head><body>
<h1>Покрытие тест-дизайна: ${esc(name)}</h1>
<div class="muted">spec: ${esc(d.spec)}${specPath !== d.spec ? ` (проверено по ${esc(specPath)})` : ''}${d.focus ? ` · focus: ${esc(d.focus)}` : ''}</div>
<div class="stats"><span>EP: ${arr(d.equivalence_classes).length}</span><span>BV: ${arr(d.boundary_values).length}</span><span>ST: ${cells} клеток${arr(st.creations).length ? ` + ${arr(st.creations).length} создание` : ''}</span><span>tests: ${arr(d.tests).length}</span><span>unknowns: ${arr(d.unknowns).length}</span><span class="${ok === quotes.length ? 'okmark' : 'notfound'}">цитаты: ${ok} из ${quotes.length} найдены</span></div>
<h2>Классы эквивалентности и граничные значения</h2>${boundariesSection(d)}
<h2>Состояние × действие</h2>${stSection(d)}
<h2>Цитата → элемент → тест</h2>${quotesSection(d, quotes, results)}
<h2>Unknowns</h2>${unknownsSection(d, qIndex)}
</body></html>
`;
}

// ───────────── main ─────────────

function resolveSpec(d, jsonPath, override) {
  if (override) return path.resolve(override);
  if (!d.spec) throw new Error('в JSON нет поля spec (передай --spec)');
  if (path.isAbsolute(d.spec)) return d.spec;
  const tries = [path.resolve(d.spec), path.resolve(path.dirname(jsonPath), d.spec)];
  return tries.find((p) => fs.existsSync(p)) ?? tries[0];
}

function processFile(jsonPath, args) {
  let d;
  try {
    d = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch (e) {
    console.error(`${jsonPath}: не удалось прочитать JSON: ${e.message}`);
    return { fatal: true };
  }
  let specPath, spec;
  try {
    specPath = resolveSpec(d, jsonPath, args.spec);
    spec = loadSpec(specPath);
  } catch (e) {
    console.error(`${jsonPath}: не удалось прочитать спеку${specPath ? ` ${specPath}` : ''}: ${e.message}`);
    return { fatal: true };
  }
  const lineStarts = [0];
  for (let i = 0; i < spec.length; i++) if (spec[i] === '\n' && i + 1 <= spec.length) lineStarts.push(i + 1);
  if (lineStarts.at(-1) === spec.length && spec.endsWith('\n')) lineStarts.pop(); // хвостового «пустого» ряда нет

  const quotes = collectQuotes(d);
  const results = quotes.map((q) => checkQuote(spec, lineStarts, q));

  const name = path.basename(jsonPath).replace(/\.design\.json$|\.json$/, '');
  const outDir = args.out ? path.resolve(args.out) : path.dirname(path.resolve(jsonPath));
  const outPath = path.join(outDir, `${name}.coverage.html`);
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outPath, renderPage(d, name, quotes, results, specPath));
  } catch (e) {
    console.error(`${jsonPath}: не удалось записать ${outPath}: ${e.message}`);
    return { fatal: true };
  }

  const bad = [];
  quotes.forEach((q, i) => { if (!results[i].ok) bad.push({ q, r: results[i] }); });
  console.log(`${jsonPath} → ${outPath}`);
  for (const { q, r } of bad) {
    const oneLine = q.text.replace(/\n/g, '\\n');
    console.log(`  не найдена [${q.owners.map((o) => o.id).join(', ')}] строка ${q.line}: «${oneLine.length > 90 ? oneLine.slice(0, 90) + '…' : oneLine}» — ${r.why}`);
  }
  console.log(`quotes: ${quotes.length - bad.length} ok, ${bad.length} not found`);
  const noEp = bvWithoutEp(d);
  for (const b of noEp) console.log(`structure: ${b.id} без EP-классов (parameter ${b.parameter})`);
  return { bad: bad.length + noEp.length };
}

const args = parseArgs(process.argv.slice(2));
let fatal = false, notFound = 0;
for (const f of args.inputs) {
  const r = processFile(f, args);
  if (r.fatal) fatal = true;
  else notFound += r.bad;
}
process.exit(fatal ? 2 : notFound ? 1 : 0);
