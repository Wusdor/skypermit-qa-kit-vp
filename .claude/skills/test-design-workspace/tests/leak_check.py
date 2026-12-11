#!/usr/bin/env python3
"""Гейт на утечку eval-знаний в SKILL.md: скил должен быть универсальным и не знать ответов
к своим evals. Детерминированно, без модели.

Что считается утечкой (сравнение SKILL.md со входами evals и specs/):
  1. фраза из 3+ латинских слов, которая встречается во входах (после снятия markdown);
  2. латинское слово, которое есть во входах и не входит в ALLOW (словарь формата и общей лексики спецификаций);
  3. «число + единица» (2 часа / 2 hours, 30 минут / 30 minutes …), которое есть во входах.
Русские пересказы фраз скрипт не ловит — их проверяет человек или судья; числа с единицами ловит на обоих языках.

Запуск из корня репо: python3 .claude/skills/test-design-workspace/tests/leak_check.py [путь к SKILL.md]
Код выхода: 0 — утечек нет, 1 — есть находки, 2 — ошибка запуска."""
import re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
SKILL = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / ".claude/skills/test-design/SKILL.md"
INPUTS = sorted((ROOT / "specs").glob("*.md")) + sorted((ROOT / ".claude/skills/test-design/evals").glob("*/files/*"))

# Ключи формата, инструменты, служебные слова и общая лексика спецификаций (включённость, порядок).
ALLOW = set("""
action actions affects allowed-tools argument-hint arguments boundary boundary_values bv- bv-id class
condition conflict covers creations description design ep- equivalence_classes expected focus gap
illegal inclusive exclusive invalid kind legal line matrix name not_applicable null parameter question
quote quotes representative response result spec st- st-c state_transitions states status step structure
t-nn test-design tests text true u-nn unknown unknowns valid value values
bash glob grep read write node json html markdown- mjs scripts skills claude render-coverage tmpdir evals coverage out found
after before between within from least most more less than greater strictly the and not any see
file source section
""".split())

UNITS = {
    "minute": r"min(?:ute)?s?|минут[аы]?|мин",
    "hour": r"h(?:ou)?rs?|hours?|час(?:а|ов)?|ч",
    "second": r"sec(?:ond)?s?|секунд[аы]?|сек",
    "day": r"days?|дн(?:я|ей)|день",
    "char": r"char(?:acter)?s?|символ(?:а|ов)?",
    "year": r"years?|лет|год(?:а)?",
    "item": r"bikes?|items?|pcs|велосипед(?:а|ов)?|штук[аи]?",
}
NUM_UNIT = re.compile(r"(\d+(?:[.,]\d+)?)\s*[-–]?\s*(" + "|".join(f"(?P<{k}>{v})" for k, v in UNITS.items()) + r")\b", re.I)


def norm(t):
    t = re.sub(r"[`*\\]", " ", t)
    return re.sub(r"\s+", " ", t).lower()


def latin_words(t):
    return re.findall(r"[a-z][a-z_\-]{2,}", t)


def num_units(t):
    out = set()
    for m in NUM_UNIT.finditer(t):
        unit = next(k for k in UNITS if m.group(k))
        out.add((m.group(1).replace(",", "."), unit))
    return out


try:
    skill_raw = SKILL.read_text(encoding="utf-8")
    inputs_raw = "\n".join(p.read_text(encoding="utf-8") for p in INPUTS)
except OSError as e:
    print(f"ошибка запуска: {e}", file=sys.stderr)
    sys.exit(2)

inp = norm(inputs_raw)
inp_words = set(latin_words(inp))
findings = []

for no, line in enumerate(skill_raw.split("\n"), 1):
    n = norm(line)
    # латинские фразы по 3 слова подряд (только из буквенных слов)
    for chunk in re.findall(r"[a-z][a-z' ]*[a-z]", n):
        ws = chunk.split()
        for i in range(len(ws) - 2):
            phrase = " ".join(ws[i:i + 3])
            if not set(ws[i:i + 3]) <= ALLOW and f" {phrase} " in f" {inp} ":
                findings.append((no, "фраза из входов", phrase))
    for w in set(latin_words(n)) - ALLOW:
        if w in inp_words:
            findings.append((no, "слово из входов", w))
    for num, unit in num_units(line):
        if (num, unit) in num_units(inputs_raw):
            findings.append((no, "число с единицей из входов", f"{num} {unit}"))

seen = set()
for no, kind, what in findings:
    if (no, kind, what) in seen:
        continue
    seen.add((no, kind, what))
    print(f"SKILL.md:{no}: {kind}: «{what}»")
print(f"leak_check: {len(seen)} находок, входов {len(INPUTS)}")
sys.exit(1 if seen else 0)
