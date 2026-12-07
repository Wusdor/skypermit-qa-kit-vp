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

# render-coverage.mjs: фикстура -> ожидаемый код выхода и подстрока вывода (None — не проверяется)
RENDER = ROOT / ".claude/skills/test-design/scripts/render-coverage.mjs"
RENDER_CASES = {
    "duration-06.good": (0, None),
    "lifecycle-02.good": (0, None),
    "bike-rental-gaps.good": (0, None),
    "duration-06.bad-quote": (1, "not found"),
    "duration-06.bad-no-ep": (1, "structure: BV-01 без EP-классов"),
}
total = len(CASES) + len(RENDER_CASES)
with tempfile.TemporaryDirectory() as tmp:
    for name, (code, needle) in RENDER_CASES.items():
        fx = HERE / "fixtures" / f"{name}.design.json"
        p = subprocess.run(["node", str(RENDER), str(fx), "--out", tmp], cwd=ROOT,
                           capture_output=True, text=True)
        ok = p.returncode == code and (needle is None or needle in p.stdout)
        failed += not ok
        print(f"{'PASS' if ok else 'FAIL'}  render {name}: exit={p.returncode}, ожидали {code}")
        if not ok:
            print(p.stdout, p.stderr)

print(f"\n{total - failed}/{total} тестов прошло")
sys.exit(1 if failed else 0)
