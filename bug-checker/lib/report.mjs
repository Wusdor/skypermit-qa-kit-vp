// Часть C: одна страница со всеми вердиктами. Решение вносит QA; инструмент его только хранит
// в браузере и выгружает по кнопке — в файлы и в Jira сам ничего не пишет.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { HOME, paths, readJson } from './config.mjs';

const LABEL = { reproduced: 'воспроизведён', not_reproduced: 'не воспроизведён', needs_data: 'нужны данные' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function buildReport({ site = 'https://vp-skypermit.atlassian.net' } = {}) {
  const queue = readJson(paths.queue, { new: [], skipped: [], processed: [] });
  const keys = existsSync(paths.runs) ? readdirSync(paths.runs).filter((k) => existsSync(join(paths.runs, k, 'verdict.json'))) : [];
  const rows = keys.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((key) => {
    const v = readJson(join(paths.runs, key, 'verdict.json'));
    const bug = readJson(join(paths.bugs, `${key}.json`), { summary: '' });
    return { ...v, summary: bug.summary, priority: bug.priority };
  });
  const pending = queue.new.filter((q) => !keys.includes(q.key));
  const href = (key, file) => `../runs/${encodeURIComponent(key)}/${encodeURIComponent(file)}`;
  const present = (key, file) => file && existsSync(join(paths.runs, key, file));
  const row = (v) => {
    const e = v.evidence ?? {};
    const link = (file, text) => (present(v.key, file) ? `<a href="${href(v.key, file)}" target="_blank" rel="noopener">${text}</a>` : '');
    const cmd = `npx playwright show-trace runs/${v.key}/trace.zip`;
    const checks = ['given', 'expect', 'actual'].flatMap((p) => (v.checks?.[p] ?? []).map((c) => `<li><b>${{ given: 'условие', expect: 'ожидалось', actual: 'в баге' }[p]}</b> ${esc(c.check)} — <span class="${c.ok ? 'ok' : 'no'}">${c.ok ? 'да' : `нет: ${esc(c.observed)}`}</span></li>`)).join('');
    const steps = (v.steps ?? []).map((s) => `<li class="${s.ok ? '' : 'no'}">${esc(s.do)} <code>${esc(s.target)}</code> ${esc(s.error ?? s.value ?? '')}</li>`).join('');
    return `<tr data-key="${esc(v.key)}" data-run="${esc(v.run_at)}">
<td><a href="${site}/browse/${esc(v.key)}" target="_blank" rel="noopener">${esc(v.key)}</a></td>
<td><div class="sum">${esc(v.summary)}</div><span class="v ${esc(v.verdict)}">${LABEL[v.verdict] ?? esc(v.verdict)}</span></td>
<td><p>${esc(v.reason)}</p>${(v.notes ?? []).map((n) => `<p class="dim">${esc(n)}</p>`).join('')}${checks || steps ? `<details><summary>Проверки и шаги</summary>${checks ? `<ul>${checks}</ul>` : ''}${steps ? `<ol>${steps}</ol>` : ''}</details>` : ''}<p class="dim">${esc(new Date(v.run_at).toLocaleString('ru-RU', { timeZone: 'Europe/Kyiv' }))}</p></td>
<td class="ev">${present(v.key, e.screenshot) ? `<a href="${href(v.key, e.screenshot)}" target="_blank" rel="noopener"><img src="${href(v.key, e.screenshot)}" alt="Скриншот ${esc(v.key)}" loading="lazy"></a>` : ''}<div>${[link(e.trace, 'trace'), link(e.console, 'console'), link(e.failed_requests, 'network')].filter(Boolean).join(' · ') || '—'}</div>${present(v.key, e.trace) ? `<button type="button" class="copy" data-cmd="${esc(cmd)}">Скопировать show-trace</button>` : ''}</td>
<td><label class="sr" for="d-${esc(v.key)}">Решение по ${esc(v.key)}</label><select id="d-${esc(v.key)}"><option value="">— не решено —</option><option>Подтвердить баг</option><option>Закрыть: не воспроизводится</option><option>Вернуть автору за данными</option><option>Ошибка в документации</option><option>Проверить вручную</option></select><textarea rows="3" aria-label="Комментарий по ${esc(v.key)}" placeholder="Комментарий QA"></textarea></td></tr>`;
  };
  const n = (x) => rows.filter((r) => r.verdict === x).length;
  const small = (title, items, text) => (items.length ? `<section><h2>${title}</h2><ul>${items.map((q) => `<li><b>${esc(q.key)}</b> ${esc(q.summary)} — ${esc(text(q))}</li>`).join('')}</ul></section>` : '');
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Баг-чекер SkyPermit</title><style>
:root{color-scheme:light dark;--bg:light-dark(#fafafa,#161719);--card:light-dark(#fff,#1f2124);--line:light-dark(#dcdfe4,#373a40);--dim:light-dark(#5c626b,#a0a6af);--red:light-dark(#b42318,#ff8a80);--green:light-dark(#1a7f45,#6fd39a);--amber:light-dark(#8a5a00,#f0c060);--link:light-dark(#0b5cad,#86b9f5)}
*{box-sizing:border-box}body{margin:0;padding:28px;background:var(--bg);font:15px/1.5 system-ui,sans-serif}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 6px}a{color:var(--link)}p{margin:0 0 6px}.dim{color:var(--dim);font-size:13px}
.wrap{overflow-x:auto;margin-top:18px;background:var(--card);border:1px solid var(--line);border-radius:8px}table{border-collapse:collapse;width:100%;min-width:1040px}th,td{padding:12px;text-align:left;vertical-align:top;border-top:1px solid var(--line)}thead th{border-top:0;font-size:13px;color:var(--dim)}
td:nth-child(1){white-space:nowrap}td:nth-child(2){width:24%}td:nth-child(3){width:34%;overflow-wrap:anywhere}.sum{margin-bottom:6px}.v{font-weight:600}.reproduced,.no{color:var(--red)}.not_reproduced,.ok{color:var(--green)}.needs_data{color:var(--amber)}
.ev img{width:170px;height:106px;object-fit:cover;object-position:top;border:1px solid var(--line);border-radius:4px;display:block;margin-bottom:6px}select,textarea,button{font:inherit;font-size:14px;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:5px;padding:5px 8px}select,textarea{width:100%;margin-bottom:6px}td:last-child{width:210px}button{cursor:pointer}button:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible{outline:2px solid var(--link);outline-offset:2px}.copy{margin-top:6px;font-size:13px}details ul,details ol{padding-left:20px;margin:6px 0;font-size:13px}.bar{display:flex;gap:10px;align-items:center;margin-top:14px;flex-wrap:wrap}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
</style></head><body><h1>Баг-чекер SkyPermit</h1><p class="dim">Воспроизведён: ${n('reproduced')} · не воспроизведён: ${n('not_reproduced')} · нужны данные: ${n('needs_data')} · пропущено: ${queue.skipped.length} · стенд skypermit.vercel.app</p>
<p class="dim">Вердикт ставит инструмент, решение — QA. Решения хранятся в этом браузере; чтобы не потерять, выгрузи файл. Trace открывается командой из папки bug-checker.</p>
<div class="wrap"><table><thead><tr><th>Ключ</th><th>Баг и вердикт</th><th>Пояснение</th><th>Доказательства</th><th>Решение QA</th></tr></thead><tbody>${rows.map(row).join('\n') || '<tr><td colspan="5">Вердиктов пока нет.</td></tr>'}</tbody></table></div>
<div class="bar"><button type="button" id="export">Выгрузить решения (CSV)</button><span id="msg" class="dim" role="status"></span></div>
${small('Без вердикта: прогон не дошёл', pending, () => 'запусти /check-bugs ещё раз')}${small('Пропущено', queue.skipped, (q) => q.reason)}
<script>
const msg=document.getElementById('msg');const rows=[...document.querySelectorAll('tr[data-key]')];
const id=r=>'bug-checker:'+r.dataset.key+':'+r.dataset.run;
for(const r of rows){const s=r.querySelector('select'),t=r.querySelector('textarea');try{const v=JSON.parse(localStorage.getItem(id(r))||'null');if(v){s.value=v.d;t.value=v.c}}catch{}
const save=()=>{try{localStorage.setItem(id(r),JSON.stringify({d:s.value,c:t.value}))}catch{msg.textContent='Браузер не сохраняет решения — выгрузи CSV до закрытия.'}};s.addEventListener('change',save);t.addEventListener('input',save)}
for(const b of document.querySelectorAll('.copy'))b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(b.dataset.cmd);msg.textContent='Скопировано: '+b.dataset.cmd}catch{msg.textContent=b.dataset.cmd}});
document.getElementById('export').addEventListener('click',()=>{const q=v=>'"'+(/^[=+@-]/.test(v)?"'":'')+v.replace(/"/g,'""')+'"';const out=[['key','verdict','decision','comment','run_at'].join(',')];for(const r of rows)out.push([r.dataset.key,r.querySelector('.v').textContent,r.querySelector('select').value,r.querySelector('textarea').value,r.dataset.run].map(q).join(','));const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\\ufeff'+out.join('\\r\\n')],{type:'text/csv'}));a.download='qa-decisions.csv';a.click();URL.revokeObjectURL(a.href)});
</script></body></html>`;
  mkdirSync(dirname(paths.report), { recursive: true });
  writeFileSync(paths.report, html);
  return { file: relative(HOME, paths.report), rows, skipped: queue.skipped, pending };
}
