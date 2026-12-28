// node --test scripts/api-diff/tests/*.test.mjs   — мутации контракта v1, по одной на каждое правило.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../snapshot.mjs';
import { diffSnapshots } from '../diff.mjs';
import { linkCases, loadCases } from '../cases.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const V1 = readFileSync(`${root}contracts/v1/03-api-contract.md`, 'utf8');
const snap1 = snapshot(V1);
function mutate(...pairs) {
  let text = V1;
  for (const [from, to] of pairs) { assert.ok(text.includes(from), `нет в v1: ${from}`); text = text.replace(from, to); }
  return diffSnapshots(snap1, snapshot(text));
}
const kinds = (r) => r.changes.map((c) => `${c.class}:${c.kind}`);

test('v1 против себя — пусто', () => assert.deepEqual(diffSnapshots(snap1, snapshot(V1)), { changes: [], review: [] }));

test('шум: CRLF, ширина таблиц, порядок строк и ключей, переносы, маркеры', () => {
  const lines = V1.split('\n');
  const i = lines.findIndex((l) => l.startsWith('| 9 |'));
  [lines[i], lines[i + 3]] = [lines[i + 3], lines[i]];
  let text = lines.join('\n')
    .replace('  "failing_gate": "TIME_WINDOW",\n  "rule_reference": "TSD-4 §3.2",', '  "rule_reference": "TSD-4 §3.2",\n  "failing_gate": "TIME_WINDOW",')
    .replace(/^\|---\|/gm, '| :--- |')
    .replace(/^\| (\d+) \| /gm, '|   $1   |  ')
    .replace(/\*\*(Endpoint 13[^*]*)\*\*/, '__$1__')
    .replace(/([a-z,]) ([a-z]+)\n([a-z])/g, '$1\n$2 $3')
    .replace(/\n/g, '\r\n');
  assert.deepEqual(diffSnapshots(snap1, snapshot(text)), { changes: [], review: [] });
});

const CASES = [
  ['эндпоинт удалён', [["| 8 | `GET` | `/zones/{code}` | Retrieve one zone |\n", '']], ['breaking:endpoint_removed']],
  ['эндпоинт добавлен', [["| 8 | `GET` | `/zones/{code}` | Retrieve one zone |\n", "| 8 | `GET` | `/zones/{code}` | Retrieve one zone |\n| 17 | `GET` | `/zones/{code}/notices` | List notices |\n"]], ['non-breaking:endpoint_added']],
  ['путь переименован', [['`/flight-requests/{id}/cancel`', '`/flight-requests/{id}/withdraw`']], ['breaking:path_changed']],
  ['метод сменился', [['| 14 | `POST` |', '| 14 | `DELETE` |']], ['breaking:method_changed']],
  ['поле ответа удалено', [[', including derived weight band', '']], ['breaking:response_field_removed']],
  ['поле 422 удалено', [['  "rule_reference": "TSD-4 §3.2",\n', ''], [/\| `rule_reference` \| Document.*\n/.exec(V1)[0], '']], ['breaking:response_field_removed']],
  ['поле 422 переименовано', [['  "message":', '  "detail":'], ['| `message` |', '| `detail` |']], ['breaking:response_field_renamed']],
  ['код ответа сменился', [['Return `400` if `X-Reviewer-Id`', 'Return `401` if `X-Reviewer-Id`']], ['breaking:status_changed']],
  ['обязательное поле запроса', [['with a required note', 'with a required note and a required `reason_code`']], ['breaking:request_field_required_added']],
  ['необязательное поле запроса', [['Create a request in `DRAFT`, under the logged-in operator', 'Create a request in `DRAFT`, under the logged-in operator; optional `contact_phone`']], ['non-breaking:request_field_optional_added']],
  ['новый фильтр', [['`state`, `zone_code`, date range', '`state`, `zone_code`, `pilot_id`, date range']], ['non-breaking:request_field_optional_added']],
  ['доступ сужен', [['Retrieve a pilot, including derived currency status (owning operator, or any reviewer)', 'Retrieve a pilot, including derived currency status (owning operator only)']], ['breaking:access_narrowed']],
  ['порядок гейтов', [['1. `PILOT` gate\n2. `AIRCRAFT` gate', '1. `AIRCRAFT` gate\n2. `PILOT` gate']], ['breaking:gate_order_changed']],
  ['убран из таблицы, назван в тексте', [["| 6 | `GET` | `/aircraft/{id}` | Retrieve an aircraft, including derived weight band (owning operator, or any reviewer) |\n", '\nEndpoint 6 (`GET /aircraft/{id}`) was retired.\n']], ['breaking:endpoint_removed']],
  ['requires a body: одно изменение вместе с кодом', [['Approve a request under review', 'Approve a request under review. Requires a JSON body with `decision_ref` (string); without it returns `422`']], ['breaking:request_field_required_added']],
  ['requires без имени поля — не поле', [['Clear the session', 'Clear the session; requires a JSON content type']], []],
  ['код в строке таблицы', [["profile, or `401`", "profile, or `404`"]], ['breaking:status_changed']],
  ['base path', [['Base path: `/api/v1`', 'Base path: `/api/v2`']], ['breaking:base_path']],
];
for (const [name, edits, expected] of CASES) test(name, () => assert.deepEqual(kinds(mutate(...edits)), expected));

test('неизвестная правка текста не теряется', () => {
  const r = mutate(['Zones have no create/update endpoints in this API.', 'Zones can be edited by admins.']);
  assert.equal(r.changes.length, 0);
  assert.ok(r.review.length >= 1);
});

test('не контракт — ошибка, а не «изменений нет»', () => assert.throws(() => snapshot('# Заметки\n\nтекст'), /не найдено ни одного эндпоинта/));

test('кейсы: вызов → update, упоминание → check, новое → пусто', () => {
  const cases = loadCases(`${root}test-cases`, root);
  const [removed] = mutate(['| 10 | `POST` | `/flight-requests/{id}/submit` | Run all four gates; move to `UNDER_REVIEW` or `REJECTED` (owning operator only) |\n', '']).changes;
  const linked = linkCases(removed, cases, snap1);
  assert.equal(linked.find((c) => c.id === 'API-OPR-006')?.level, 'update');
  assert.equal(linked.find((c) => c.id === 'API-ANON-007'), undefined);
});
