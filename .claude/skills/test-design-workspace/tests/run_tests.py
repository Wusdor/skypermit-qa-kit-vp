#!/usr/bin/env python3
"""Тесты на check_design.py: позитивные фикстуры обязаны пройти все проверки,
негативные — провалить ровно ожидаемую проверку. Без сети, без модели.
Запуск из корня репо: python3 .claude/skills/test-design-workspace/tests/run_tests.py"""
import json, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
WS = HERE.parent
ROOT = WS.parents[2]
CHECKER = WS / "check_design.py"
SPECS = {
    "duration-06": ROOT / "specs/06-business-rules.md",
    "lifecycle-02": ROOT / "specs/02-state-machine.md",
    "bike-rental-gaps": ROOT / ".claude/skills/test-design/evals/bike-rental-gaps/files/bike-rental.md",
}
# фикстура -> подстрока текста проверки, которая должна упасть (None — всё проходит)
CASES = {
    "duration-06.good": None,
    "duration-06.bad-quote": "дословная подстрока файла",
    "duration-06.bad-response": "response.status",
    "duration-06.bad-scope": "цитаты только из правила длительности",
    "lifecycle-02.good": None,
    "lifecycle-02.bad-multiline-line": "дословная подстрока файла",
    "bike-rental-gaps.good": None,
    "bike-rental-gaps.good-tmp-path": None,  # регрессия: «501» из пути спеки не код ответа
    "bike-rental-gaps.bad-pseudo-state": "Нет «несостояний»",
}

failed = 0
for name, must_fail in CASES.items():
    case = name.split(".")[0]
    fx = HERE / "fixtures" / f"{name}.design.json"
    p = subprocess.run([sys.executable, str(CHECKER), case, str(fx), str(SPECS[case])],
                       capture_output=True, text=True)
    res = json.loads(p.stdout)
    fails = [r["text"] for r in res if not r["passed"]]
    if must_fail is None:
        ok = p.returncode == 0 and not fails
    else:
        ok = p.returncode == 1 and any(must_fail in f for f in fails)
    failed += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {name}: exit={p.returncode}, провалено={fails or 'ничего'}")

# render-coverage.mjs: фикстура -> (код выхода, подстрока stdout, подстрока HTML); None — не проверяется.
# --spec передаётся явно: поле spec в фикстурах может быть путём с другой машины.
RENDER = ROOT / ".claude/skills/test-design/scripts/render-coverage.mjs"
RENDER_CASES = {
    "duration-06.good": (0, None, "ответ при нарушении: failing_gate: TIME_WINDOW / rule_reference: TSD-4 §3"),
    "lifecycle-02.good": (0, None, None),
    "lifecycle-02.good-condition": (0, None, "если: only up to 2 hours before window_start"),
    "bike-rental-gaps.good": (0, None, None),
    "duration-06.bad-quote": (1, "not found", None),
    "duration-06.bad-no-ep": (1, "structure: BV-01 без EP-классов", None),
    "lifecycle-02.bad-condition-line": (1, "not found", None),
}
total = len(CASES) + len(RENDER_CASES)
with tempfile.TemporaryDirectory() as tmp:
    for name, (code, needle, html_needle) in RENDER_CASES.items():
        case = name.split(".")[0]
        fx = HERE / "fixtures" / f"{name}.design.json"
        p = subprocess.run(["node", str(RENDER), str(fx), "--out", tmp, "--spec", str(SPECS[case])],
                           cwd=ROOT, capture_output=True, text=True)
        html = Path(tmp, f"{name}.coverage.html")
        html_text = html.read_text(encoding="utf-8") if html.exists() else ""
        ok = (p.returncode == code and (needle is None or needle in p.stdout)
              and (html_needle is None or html_needle in html_text))
        failed += not ok
        print(f"{'PASS' if ok else 'FAIL'}  render {name}: exit={p.returncode}, ожидали {code}")
        if not ok:
            print(p.stdout, p.stderr)

# leak_check.py: настоящий SKILL.md — без утечек; копия с подмешанными фразами из входов — exit 1.
LEAK = HERE / "leak_check.py"
skill = ROOT / ".claude/skills/test-design/SKILL.md"
with tempfile.TemporaryDirectory() as tmp:
    leaky = Path(tmp, "SKILL.md")
    leaky.write_text(skill.read_text(encoding="utf-8")
                     + "\n- Пример: отмена за 2 часа до старта.\n- Цитата: any transition not shown below.\n",
                     encoding="utf-8")
    for label, path, code, needles in [
        ("SKILL.md без утечек", skill, 0, []),
        ("SKILL.md с подмешанной утечкой", leaky, 1, ["«2 hour»", "«any transition not»"]),
    ]:
        p = subprocess.run([sys.executable, str(LEAK), str(path)], cwd=ROOT, capture_output=True, text=True)
        ok = p.returncode == code and all(n in p.stdout for n in needles)
        failed += not ok
        total += 1
        print(f"{'PASS' if ok else 'FAIL'}  leak {label}: exit={p.returncode}, ожидали {code}")
        if not ok:
            print(p.stdout, p.stderr)

print(f"\n{total - failed}/{total} тестов прошло")
sys.exit(1 if failed else 0)
