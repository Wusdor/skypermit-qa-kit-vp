#!/usr/bin/env node
// PostToolUse-хук скила check-bugs: ответ Jira сохраняется на диск как есть, без пересказа моделью.
// stdin: { tool_name, tool_input, tool_response }. Пишет bug-checker/bugs/<KEY>.json.
// Задачи без поля description не сохраняет: по ним нельзя составить шаги.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths, writeJson } from '../../bug-checker/lib/config.mjs';
import { extractIssues } from '../../bug-checker/lib/jira.mjs';

const say = (text) => process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } })}\n`);
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const issues = [...extractIssues(input.tool_response).values()];
  const full = issues.filter((i) => i.has_description_field);
  for (const { has_description_field: _, ...issue } of full) writeJson(join(paths.bugs, `${issue.key}.json`), issue);
  if (!issues.length) say('jira-capture: задач в ответе не распознал, на диск ничего не записано. Не продолжай /check-bugs: покажи это пользователю.');
  else say(`jira-capture: сохранено ${full.length} из ${issues.length} в bug-checker/bugs/${full.length < issues.length ? ' — у остальных нет описания: повтори запрос с view = evidence' : ''}.`);
} catch (err) {
  say(`jira-capture: НЕ сохранено — ${err.message}. Не продолжай /check-bugs: покажи это пользователю.`);
}
