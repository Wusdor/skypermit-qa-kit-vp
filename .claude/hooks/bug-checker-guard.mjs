#!/usr/bin/env node
// PreToolUse-страховка баг-чекера. Подключается во frontmatter скила check-bugs и субагента bug-steps-writer,
// а не в settings.json: остальным скилам кита запись в Jira по-прежнему доступна с подтверждением.
// Режим check-bugs: Jira — только чтение; ../skypermit и файлы, которые создаёт инструмент, не пишутся;
//   адреса — только skypermit.vercel.app; браузер — только через cli.mjs.
// Режим steps (аргумент «steps»): Write только в bug-checker/runs/<KEY>/steps.json.
// Ошибка разбора — deny: fail-closed.
import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const MODE = process.argv[2] ?? 'check-bugs';
const HOST = 'skypermit.vercel.app';
const JIRA_READ = /__(searchJiraIssuesUsingJql|getJiraIssue)$/;
const deny = (reason) => {
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `bug-checker-guard: ${reason}` } })}\n`);
  process.exit(0);
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const tool = input.tool_name;
  if (!tool) throw new Error('нет tool_name');
  const args = input.tool_input ?? {};
  const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;

  if (tool.startsWith('mcp__') && !JIRA_READ.test(tool)) deny(`${tool} запрещён: во время /check-bugs из MCP доступно только чтение Jira. После /clear ограничение снимается.`);

  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const file = args.file_path ?? args.notebook_path;
    if (!root || !file) throw new Error('нет пути файла');
    const rel = relative(root, resolve(input.cwd ?? root, file)).split(sep).join('/');
    if (MODE === 'steps') {
      if (!/^bug-checker\/runs\/[A-Z][A-Z0-9]+-\d+\/steps\.json$/.test(rel)) deny(`${rel}: субагент пишет только bug-checker/runs/<KEY>/steps.json`);
    } else {
      if (/^\.\.\/(?:.*\/)?skypermit(\/|$)/.test(rel)) deny(`${rel}: ../skypermit только читаем`);
      if (/^bug-checker\/(runs\/.*(?<!steps\.json)|state\/.*|report\/.*|bugs\/.*)$/.test(rel)) deny(`${rel}: вердикты, состояние и отчёт пишет только инструмент`);
    }
  }

  if (tool === 'Bash') {
    const cmd = String(args.command ?? '');
    for (const m of cmd.matchAll(/\b(?:https?|wss?|ftp):\/\/(?:[^\s/@'"]*@)?([^\s/:'"?#]+)/gi)) if (m[1].toLowerCase() !== HOST) deny(`адрес ${m[1]}: разрешён только ${HOST}`);
    if (/\bplaywright\b/.test(cmd) && !/show-trace/.test(cmd)) deny('браузер запускает только node bug-checker/cli.mjs run');
    if (/skypermit\/(?!qa-kit)/.test(cmd.replace(/skypermit-qa-kit[\w-]*/g, '')) && /(^|[;&|\s])(rm|mv|cp|tee|sed\s+-i|touch|mkdir|git)\b|>/.test(cmd)) deny('../skypermit только читаем');
  }
} catch (err) {
  deny(`ошибка, вызов заблокирован: ${err.message}`);
}
