// cd bug-checker && npm test — без сети: браузерные тесты идут на подставленных страницах.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = mkdtempSync(join(tmpdir(), 'bug-checker-'));
const app = join(home, 'skypermit');
process.env.BUG_CHECKER_HOME = home;
process.env.SKYPERMIT_DIR = app;
mkdirSync(join(app, 'app'), { recursive: true });
mkdirSync(join(app, 'components'), { recursive: true });
mkdirSync(join(app, 'docs'), { recursive: true });
writeFileSync(join(app, 'app', 'page.tsx'), '<Button testId="go" /> <p data-testid="out" /> <tr data-testid={`row-${r.id}`} /> // data-testid="in-comment"\n<input data-testid="name" /> <b data-testid="off" />');
writeFileSync(join(app, 'docs', '04-frontend-spec.md'), 'Кнопка `export-button` выгружает список.');

const { extractIssues, buildQueue, markProcessed } = await import('../lib/jira.mjs');
const { loadTestids } = await import('../lib/testids.mjs');
const { validateSteps } = await import('../lib/steps.mjs');
const { resolveValue } = await import('../lib/values.mjs');
const { runBug, InfraError } = await import('../lib/runner.mjs');
const { buildReport } = await import('../lib/report.mjs');
const root = fileURLToPath(new URL('../../', import.meta.url));

const issue = (key, over = {}) => ({ key, fields: { summary: key, issuetype: { name: 'Bug' }, status: { name: 'To Do', statusCategory: { name: 'To Do' } }, labels: ['bug'], description: 'd', updated: '1', ...over } });
const put = (i) => { const [x] = extractIssues({ data: { issues: [i] } }).values(); mkdirSync(join(home, 'bugs'), { recursive: true }); writeFileSync(join(home, 'bugs', `${x.key}.json`), JSON.stringify(x)); };

test('Jira: любая обёртка ответа MCP', () => {
  const data = { data: { issues: [issue('TS-1')] } };
  for (const v of [data, JSON.stringify(data), [{ type: 'text', text: JSON.stringify(data) }], { content: [{ type: 'text', text: JSON.stringify(data) }] }]) assert.deepEqual([...extractIssues(v).keys()], ['TS-1']);
});

test('Jira: ответ без описания на диск не попадает, хук подсказывает view = evidence', () => {
  const { description: _, ...fields } = issue('TS-9').fields;
  const capture = (f) => spawnSync('node', [join(root, '.claude/hooks/jira-capture.mjs')], { input: JSON.stringify({ tool_response: { data: { issues: [{ key: 'TS-9', fields: f }] } } }), env: process.env, encoding: 'utf8' }).stdout;
  assert.match(capture(fields), /сохранено 0 из 1.*view = evidence/);
  assert.ok(!existsSync(join(home, 'bugs', 'TS-9.json')));
  assert.match(capture({ ...fields, description: 'd', status: { name: 'Done', statusCategory: { name: 'Done' } } }), /сохранено 1 из 1/);
});

test('очередь: тип, метка, статус; повтор только после правки описания, не после комментария', () => {
  put(issue('TS-1'));
  put(issue('TS-2', { status: { name: 'Done', statusCategory: { name: 'Done' } } }));
  put(issue('TS-3', { issuetype: { name: 'Task' }, labels: ['copy'] }));
  put(issue('TS-4', { issuetype: { name: 'Task' }, labels: ['bug'] }));
  assert.deepEqual(buildQueue().new.map((x) => x.key), ['TS-1', 'TS-4']);
  markProcessed('TS-1', 'reproduced');
  put(issue('TS-1', { updated: '2' }));
  assert.deepEqual(buildQueue().new.map((x) => x.key), ['TS-4']);
  put(issue('TS-1', { description: 'другое' }));
  assert.deepEqual(buildQueue().new.map((x) => x.key), ['TS-1', 'TS-4']);
});

test('data-testid: пропы и шаблоны есть, комментарии — нет', () => {
  const t = loadTestids();
  assert.deepEqual(['go', 'out', 'row-x1', 'in-comment', 'nope'].map(t.has), [true, true, true, false, false]);
});

const doc = (over = {}) => ({ key: 'TS-1', requires: { session: 'none' }, steps: [{ do: 'goto', url: '/' }, { do: 'click', testid: 'go' }], expect: [{ testid: 'out', equals: 'good' }], actual: [{ testid: 'out', equals: 'bad' }], missing: [], ...over });
test('steps: селектора нет → пробел; назван в спецификации → отдельный баг', () => {
  const v = (id) => validateSteps(doc({ steps: [{ do: 'click', testid: id }] }), 'TS-1', loadTestids()).gaps.join();
  assert.match(v('nope'), /нет в коде.*тоже не назван/);
  assert.match(v('export-button'), /отдельный баг/);
});
test('steps: ошибки формата', () => {
  const e = (over) => validateSteps(doc(over), 'TS-1', loadTestids()).errors.join('\n');
  assert.equal(e({}), '');
  assert.match(e({ steps: [{ do: 'goto', url: 'https://example.com' }] }), /относительный/);
  assert.match(e({ steps: [{ do: 'goto', url: '//example.com' }] }), /относительный/);
  assert.match(e({ steps: [{ do: 'fill', testid: 'name', value: '$OPERATOR_PASSWORD' }] }), /пароль/);
  assert.match(e({ steps: [{ do: 'fill', testid: 'name', value: '{{id}}' }] }), /не сохранено/);
  assert.match(e({ actual: [] }), /actual пуст/);
  assert.match(e({ actual: [{ testid: 'out', equals: 'good' }] }), /совпадают/);
  assert.match(e({ steps: [{ do: 'eval', testid: 'go' }] }), /неизвестное действие/);
});

test('даты: киевские сутки, конец месяца, переход через полночь', () => {
  const ctx = (iso) => ({ now: new Date(iso), run: 'r', saved: {} });
  assert.equal(resolveValue('{{today+1d 10:00}}', ctx('2026-12-28T22:30:00Z')), '2026-12-30T10:00');
  assert.equal(resolveValue('{{today-1mo}}', ctx('2027-03-31T10:00:00Z')), '2027-02-28');
  assert.equal(resolveValue('{{now+90min}}', ctx('2026-12-28T21:00:00Z')), '2026-12-29T00:30');
});

let browser;
before(async () => { const { chromium } = await import('playwright'); browser = await chromium.launch(); });
after(() => browser?.close());
const page = (result, status = 200) => ({
  route: (c) => c.route('https://skypermit.vercel.app/**', (r) => (new URL(r.request().url()).pathname.startsWith('/api/')
    ? new Promise((ok) => { setTimeout(ok, 300); }).then(() => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ result }) }))
    : r.fulfill({ contentType: 'text/html', body: '<p data-testid="out">good</p><button data-testid="off" disabled>x</button><button data-testid="go" onclick="fetch(\'/api/v1/x\',{method:\'POST\'}).then(r=>r.json()).then(j=>{document.querySelector(\'[data-testid=out]\').textContent=j.result})">go</button><script>fetch("https://example.com/").catch(()=>{})</script>' }))),
  session: async () => ({ level: 'L1' }),
});
const run = (over, result = 'bad', status) => runBug(browser, doc(over), { env: {}, hooks: page(result, status) });

test('вердикты: reproduced ждёт ответа API, а не старый текст; доказательства на месте', async () => {
  const v = await run();
  assert.equal(v.verdict, 'reproduced');
  for (const f of ['final.png', 'trace.zip', 'console.json', 'network.json']) assert.ok(existsSync(join(home, 'runs', 'TS-1', f)), f);
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'runs', 'TS-1', 'network.json'))).blocked_hosts, ['example.com']);
  assert.ok(!readFileSync(join(home, 'runs', 'TS-1', 'console.json'), 'utf8').includes('BLOCKED_BY_CLIENT'), 'наша же блокировка хостов — не ошибка приложения');
});
test('not_reproduced', async () => assert.equal((await run({}, 'good')).verdict, 'not_reproduced'));
test('третье поведение → needs_data', async () => assert.match((await run({}, 'странно')).reason, /не похоже ни на/));
test('given не выполнено → needs_data', async () => assert.match((await run({ given: [{ testid: 'off', state: 'enabled' }] })).reason, /до бага дело не дошло/));
test('уровень оператора ниже нужного → needs_data без шагов', async () => {
  const v = await run({ requires: { session: 'operator', operator_level: 'L2' } });
  assert.equal(v.verdict, 'needs_data'); assert.equal(v.steps.length, 0); assert.match(v.reason, /L2/);
});
test('неактивную кнопку click_if_enabled не жмёт', async () => assert.match((await run({ steps: [{ do: 'goto', url: '/' }, { do: 'click_if_enabled', testid: 'off' }, { do: 'click', testid: 'go' }] })).steps[1].value, /неактивна/));
test('5xx → сбой окружения, вердикта нет', async () => {
  await assert.rejects(run({}, 'x', 503), InfraError);
  assert.ok(!existsSync(join(home, 'runs', 'TS-1', 'verdict.json')));
});

test('страница: текст бага экранирован', () => {
  put(issue('TS-1', { summary: '<img src=x onerror=alert(1)>' }));
  writeFileSync(join(home, 'runs', 'TS-1', 'verdict.json'), JSON.stringify({ key: 'TS-1', verdict: 'needs_data', reason: '<script>1</script>', run_at: '2026-12-28T10:00:00Z' }));
  buildReport();
  const html = readFileSync(join(home, 'report', 'index.html'), 'utf8');
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>1'));
});

const guard = (tool_name, tool_input, mode = []) => {
  const r = spawnSync('node', [join(root, '.claude/hooks/bug-checker-guard.mjs'), ...mode], { input: JSON.stringify({ tool_name, tool_input, cwd: root }), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8' });
  return r.stdout.includes('"deny"') ? 'deny' : 'pass';
};
test('guard: Jira только на чтение, skypermit и вердикты не пишутся, чужие адреса закрыты', () => {
  const cases = [
    ['mcp__atlassian__searchJiraIssuesUsingJql', {}, 'pass'], ['mcp__atlassian__editJiraIssue', {}, 'deny'], ['mcp__atlassian__addOrEditJiraIssueComment', {}, 'deny'],
    ['mcp__atlassian__transitionJiraIssue', {}, 'deny'], ['mcp__atlassian__executeWrite', {}, 'deny'], ['mcp__playwright__browser_navigate', { url: 'https://skypermit.vercel.app' }, 'deny'],
    ['Edit', { file_path: '../skypermit/app/page.tsx' }, 'deny'], ['Write', { file_path: 'bug-checker/runs/TS-1/verdict.json' }, 'deny'], ['Write', { file_path: 'bug-checker/state/processed.json' }, 'deny'],
    ['Write', { file_path: 'bug-checker/runs/TS-1/steps.json' }, 'pass'], ['Edit', { file_path: 'README.md' }, 'pass'],
    ['Bash', { command: 'node bug-checker/cli.mjs run' }, 'pass'], ['Bash', { command: 'curl https://example.com' }, 'deny'], ['Bash', { command: 'curl https://skypermit.vercel.app.evil.com' }, 'deny'],
    ['Bash', { command: 'cat ../skypermit/app/page.tsx' }, 'pass'], ['Bash', { command: 'echo x > ../skypermit/a.txt' }, 'deny'], ['Bash', { command: 'npx playwright test' }, 'deny'],
  ];
  for (const [tool, input, want] of cases) assert.equal(guard(tool, input), want, `${tool} ${JSON.stringify(input)}`);
  assert.equal(guard('Write', { file_path: 'bug-checker/runs/TS-1/steps.json' }, ['steps']), 'pass');
  assert.equal(guard('Write', { file_path: 'README.md' }, ['steps']), 'deny');
  assert.equal(guard(undefined, {}), 'deny');
});
