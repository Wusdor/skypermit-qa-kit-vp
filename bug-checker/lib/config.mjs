import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = process.env.BUG_CHECKER_HOME ? resolve(process.env.BUG_CHECKER_HOME) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CODE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SKYPERMIT = process.env.SKYPERMIT_DIR ? resolve(process.env.SKYPERMIT_DIR) : resolve(CODE, '..', '..', 'skypermit');
export const BASE_URL = 'https://skypermit.vercel.app';
export const TIMEZONE = 'Europe/Kyiv';
export const KEY = /^[A-Z][A-Z0-9]+-\d+$/;

export const paths = {
  bugs: join(HOME, 'bugs'),
  runs: join(HOME, 'runs'),
  state: join(HOME, 'state', 'processed.json'),
  queue: join(HOME, 'state', 'queue.json'),
  report: join(HOME, 'report', 'index.html'),
  env: join(HOME, '.env'),
};

export function readJson(file, fallback) {
  if (!existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`нет файла ${file}`);
  }
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (err) { throw new Error(`${file}: не JSON — ${err.message}`); }
}

// Запись через временный файл: оборванный прогон не оставит половину JSON.
export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export function readEnv() {
  const env = {};
  if (!existsSync(paths.env)) return env;
  for (const line of readFileSync(paths.env, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return env;
}
