#!/usr/bin/env node
// PostToolUse-хук (Edit|Write): правка файла в docs/ запускает сравнение docs/03-api-contract.md
// с принятым снимком snapshots/baseline.json и отдаёт результат Claude через additionalContext.
// Ничего не блокирует и не правит. Файлы вне docs/ — выход без вывода.
// Ограничение: правки через Bash (sed, cp, git pull) этот хук не видит — для них /api-diff baseline docs.

import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const say = (text) => process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } })}\n`);

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
  const target = input.tool_input?.file_path;
  if (!root || !target) process.exit(0);
  const rel = relative(root, resolve(input.cwd ?? root, target)).split(sep).join('/');
  if (!rel.startsWith('docs/')) process.exit(0);

  const { compare, render } = await import(new URL('../../scripts/api-diff.mjs', import.meta.url));
  const result = compare('baseline', 'docs');
  const head = `api-diff (хук, правка ${rel}): `;
  say(result.changes.length || result.review.length
    ? `${head}контракт отличается от baseline. Покажи пользователю таблицу и списки кейсов; сами кейсы не правь.\n\n${render(result)}`
    : `${head}змін немає (изменений нет).`);
} catch (err) {
  // Проверка не прошла — говорим об этом, а не молчим: тишина выглядела бы как «изменений нет».
  say(`api-diff (хук): проверка НЕ выполнена — ${err.message}`);
}
