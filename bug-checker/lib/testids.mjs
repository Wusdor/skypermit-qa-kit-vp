// data-testid, которые реально есть в коде SkyPermit, и упоминания в спецификации.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKYPERMIT } from './config.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules' || e.name.startsWith('.')) return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(tsx|jsx)$/.test(e.name) ? [p] : [];
  });
}

export function loadTestids(dir = SKYPERMIT) {
  const roots = ['app', 'components'].map((d) => join(dir, d)).filter(existsSync);
  if (!roots.length) throw new Error(`нет кода SkyPermit в ${dir}: селекторы проверить не по чему`);
  const literals = new Set();
  const templates = new Set();
  for (const file of roots.flatMap(walk)) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    for (const m of src.matchAll(/(?:data-testid|testId|testid)\s*(?:=|:)\s*\{?\s*['"]([\w-]+)['"]/g)) literals.add(m[1]);
    for (const m of src.matchAll(/(?:data-testid|testId|testid)\s*=\s*\{?[^`\n}]*`([^`]+)`/g)) templates.add(m[1]);
  }
  const patterns = [];
  for (const t of templates) {
    const [head, ...rest] = t.split(/\$\{[^}]*\}/);
    if (head) patterns.push(new RegExp(`^${esc(head)}${rest.map((r) => `[\\w-]+${esc(r)}`).join('')}$`));
    // `${testId}-dismiss`: приставка — любой из известных селекторов
    else if (rest.length === 1 && rest[0]) for (const l of [...literals]) literals.add(`${l}${rest[0]}`);
  }
  if (!literals.size) throw new Error(`в ${dir} не найдено ни одного data-testid`);
  return { has: (id) => literals.has(id) || patterns.some((p) => p.test(id)), literals: [...literals].sort(), patterns: patterns.map(String).sort() };
}

export function inSpec(id, dir = SKYPERMIT) {
  const file = join(dir, 'docs', '04-frontend-spec.md');
  return existsSync(file) ? new RegExp(`(^|[^\\w-])${esc(id)}($|[^\\w-])`).test(readFileSync(file, 'utf8')) : null;
}
