// Подстановки в значениях шагов. Даты считаются в киевском времени на момент прогона.
//   {{run}}                 уникальный суффикс прогона
//   {{today+1d 10:00}}      2027-01-05T10:00 — для полей datetime-local
//   {{today-17mo}}          2025-07-28 — для полей date
//   {{now+390min}}          момент через 390 минут, datetime-local
//   {{имя}}                 сохранённое шагом save
//   $OPERATOR_EMAIL         из .env; пароль в шагах запрещён
import { TIMEZONE } from './config.mjs';

function kyiv(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hm: `${p.hour}:${p.minute}` };
}
const pad = (n) => String(n).padStart(2, '0');
const DATE = /^today(?:([+-]\d+)(d|mo))?(?: ([01]\d|2[0-3]):([0-5]\d))?$/;
const NOW = /^now(?:([+-]\d+)min)?$/;
export const RESERVED = (name) => name === 'run' || DATE.test(name) || NOW.test(name);

export function resolveValue(text, ctx) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/\$OPERATOR_EMAIL\b/g, () => ctx.email ?? '')
    .replace(/\{\{([^{}]+)\}\}/g, (_, raw) => {
      const name = raw.trim();
      if (name === 'run') return ctx.run;
      const date = name.match(DATE);
      if (date) {
        const t = kyiv(ctx.now);
        let day;
        if (date[2] === 'mo') {
          const first = new Date(Date.UTC(t.y, t.m - 1 + Number(date[1]), 1));
          const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
          day = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(t.d, last)));
        } else day = new Date(Date.UTC(t.y, t.m - 1, t.d + Number(date[1] ?? 0)));
        const iso = `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
        return date[3] ? `${iso}T${date[3]}:${date[4]}` : iso;
      }
      const now = name.match(NOW);
      if (now) { const t = kyiv(new Date(ctx.now.getTime() + Number(now[1] ?? 0) * 60_000)); return `${t.y}-${pad(t.m)}-${pad(t.d)}T${t.hm}`; }
      if (!(name in ctx.saved)) throw new Error(`неизвестная подстановка {{${name}}}`);
      return ctx.saved[name];
    });
}
