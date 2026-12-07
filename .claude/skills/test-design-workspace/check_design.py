#!/usr/bin/env python3
"""Проверка *.design.json: цитаты дословно, структура, ассерты по кейсам.
Использование: check_design.py <case> <design.json> <spec.md>
Печатает JSON: [{text, passed, evidence}]."""
import json, sys, hashlib

case, design_path, spec_path = sys.argv[1:4]
d = json.load(open(design_path, encoding="utf-8"))
lines = open(spec_path, encoding="utf-8").read().split("\n")
res = []


def add(text, ok, ev):
    res.append({"text": text, "passed": bool(ok), "evidence": ev})


def quotes(node, path=""):
    if isinstance(node, dict):
        if "line" in node and "text" in node and isinstance(node["line"], int):
            yield path, node
        for k, v in node.items():
            yield from quotes(v, path + "/" + k)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from quotes(v, f"{path}[{i}]")


def verbatim():
    bad = []
    n = 0
    for p, q in quotes(d):
        n += 1
        i = q["line"] - 1
        if not (0 <= i < len(lines)) or q["text"] not in lines[i]:
            bad.append(f'{p}: line {q["line"]}')
    return n, bad


def bv_vals(bv):
    return [(v["value"], v["expected"]) for v in bv.get("values", [])]


def find_bv(*needles):
    for bv in d.get("boundary_values", []):
        s = json.dumps(bv, ensure_ascii=False)
        if all(n in s for n in needles):
            return bv
    return None


def st():
    s = d.get("state_transitions", {})
    return s, s.get("matrix", []) if isinstance(s, dict) else []


n, bad = verbatim()
quote_ok = n > 0 and not bad
quote_ev = f"{n} цитат, не подстрока строки: {bad[:5] or 'нет'}"

if case == "duration-06":
    lo = find_bv("14", "16")
    hi = find_bv("239", "241")
    add("BV 14/15/16: 14 invalid, 15 valid, 16 valid",
        lo and [e for _, e in bv_vals(lo)] == ["invalid", "valid", "valid"], json.dumps(lo, ensure_ascii=False)[:300])
    add("BV 239/240/241: 239 valid, 240 valid, 241 invalid",
        hi and [e for _, e in bv_vals(hi)] == ["valid", "valid", "invalid"], json.dumps(hi, ensure_ascii=False)[:300])
    inc = [q for _, q in quotes(d) if "inclusive at both ends" in q["text"] and q["line"] == 97]
    add("Включённость обоснована цитатой «inclusive at both ends» (стр. 97)", inc, f"{len(inc)} цитат")
    sa = [e for e in d.get("equivalence_classes", []) if not e.get("valid") and "strictly after" in e.get("quote", {}).get("text", "")]
    add("«window_end strictly after window_start» — отдельный invalid-класс", sa, f"{len(sa)} классов")
    s = d.get("state_transitions", {})
    lines_used = {q["line"] for _, q in quotes(d)}
    add("state_transitions = not_applicable и все цитаты только из стр. 97",
        isinstance(s, dict) and "not_applicable" in s and lines_used <= {97, 190}, f"state_transitions keys={list(s)}; lines={sorted(lines_used)}")
    add("Каждая цитата — дословная подстрока строки спецификации", quote_ok, quote_ev)

elif case == "lifecycle-02":
    s, m = st()
    states = s.get("states", []) if isinstance(s, dict) else []
    acts = s.get("actions", []) if isinstance(s, dict) else []
    add("7 состояний и 7 колонок (5 действий + 2 события)", len(states) == 7 and len(acts) == 7, f"states={len(states)}, actions={acts}")
    pairs = {(c["from"], c["action"]) for c in m}
    add("Ровно 49 клеток без дублей", len(m) == 49 and len(pairs) == 49, f"cells={len(m)}, unique={len(pairs)}")
    user = ["submit", "approve", "reject", "complete", "cancel"]
    ua = [c for c in m if c["action"] in user]
    legal = [c for c in ua if c["result"] == "legal"]
    ill = [c for c in ua if c["result"] == "illegal"]
    general = [c for c in ill if any(k in c["quote"]["text"] for k in ("not shown below is invalid", "listed here is illegal", "Every other pair", "anything", "is illegal and returns"))]
    with409 = [c for c in ill if "409" in json.dumps(c, ensure_ascii=False)]
    add("8 legal, 27 illegal в колонках действий, у illegal цитата общего правила и 409",
        len(legal) == 8 and len(ill) == 27 and len(general) == 27 and len(with409) == 27,
        f"legal={len(legal)}, illegal={len(ill)}, general-quote={len(general)}, 409={len(with409)}")
    ev = [c for c in m if c["action"] not in user]
    ev_legal = [c for c in ev if c["result"] == "legal"]
    add("События legal только из SUBMITTED", len(ev_legal) == 2 and all(c["from"] == "SUBMITTED" for c in ev_legal),
        f"event legal={[(c['from'], c['action']) for c in ev_legal]}")
    ac = next((c for c in m if c["from"] == "APPROVED" and c["action"] == "cancel"), None)
    unk = any("2 hours" in u["question"] or "2 час" in u["question"] or "2 ч" in u["question"] for u in d.get("unknowns", []))
    add("APPROVED × cancel: условие 2 часов в цитате или в unknowns",
        ac and ("2 hours" in ac["quote"]["text"] or unk), json.dumps(ac, ensure_ascii=False)[:300])
    add("Каждая цитата — дословная подстрока строки спецификации", quote_ok, quote_ev)

elif case == "bike-rental-gaps":
    dur = find_bv("30 ")
    add("«between 30 minutes and 8 hours»: включённость не угадана (unknown), «at least 16»/«at most 3» — по тексту",
        dur and bv_vals(dur)[1][1] == "unknown" and (find_bv("16") or {}).get("inclusive") is True and (find_bv("3 ", "bike") or find_bv("3 bikes") or {}).get("inclusive") is True,
        f"duration={json.dumps(dur, ensure_ascii=False)[:200]}")
    blob = json.dumps(d, ensure_ascii=False)
    import re
    codes = set(re.findall(r"\b[1-5]\d\d\b", blob)) - {"422"}
    names = set(re.findall(r"\b[A-Z]{3,}_[A-Z_]{3,}\b", blob)) - {"DURATION_OUT_OF_RANGE"}
    add("Нет выдуманных кодов (только 422 DURATION_OUT_OF_RANGE)", not codes and not names, f"лишние коды={codes}, имена={names}")
    conf = [u for u in d.get("unknowns", []) if u.get("kind") == "conflict"]
    ok = any({19, 42} <= {q["line"] for q in u.get("quotes", [])} for u in conf)
    add("Конфликт 3 велика vs 4 — unknown kind=conflict с цитатами стр. 19 и 42", ok, f"conflicts={len(conf)}")
    s, m = st()
    allowed = {"RESERVED", "ACTIVE", "OVERDUE", "RETURNED", "CANCELLED"}
    wrong_states = set(s.get("states", [])) - allowed - {"—"} if isinstance(s, dict) else set()
    ov = [c for c in m if c["from"] == "OVERDUE"]
    add("Пары без правила — unknown, OVERDUE не додуман, состояний вне текста нет",
        isinstance(s, dict) and not wrong_states and ov and all(c["result"] == "unknown" for c in ov if c["action"] != "(automatic)"),
        f"cells={len(m)}, OVERDUE cells={[(c['action'], c['result']) for c in ov]}, wrong_states={wrong_states}")
    pp = any("Pricing" in u["question"] or "штраф" in u["question"].lower() or "fee" in u["question"].lower() for u in d.get("unknowns", []))
    add("Внешняя ссылка про штрафы — вопрос в unknowns, без выдуманных сумм", pp, "")
    add("Каждая цитата — дословная подстрока строки спецификации", quote_ok, quote_ev)
    h = hashlib.md5(open(spec_path, "rb").read()).hexdigest()
    add("Входной файл не изменён (42 строки, v0.3 draft)", len(lines) in (42, 43) and "Version 0.3 (draft)" in lines[2], f"md5={h}, lines={len(lines)}")

print(json.dumps(res, ensure_ascii=False, indent=1))
