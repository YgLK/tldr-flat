"""Regex baseline: how far do rules get without a model? (The rules were written by an LLM.)

Scores the rules the extension runs by default (src/rules.ts, called through node) with the students' scorer,
on the same input: title, price, czynsz field, flattened description. Tune the rules on train/val (teacher
labels) only; test is for the final run.

Usage:
  python3 -I research/regex_baseline.py train|val|test [--misses N]
  python3 -I research/regex_baseline.py test --compare research/data/runs/<run>/test_preds.jsonl
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "train"))
from eval_student import (  # noqa: E402
    badge_tuple, load_test_rows, make_naive_baseline, parse_student_json, score_predictions, target_total)

def predict(rows: list[dict]) -> dict[str, str]:
    """The answers of src/rules.ts, by listing id."""
    listings = []
    for r in rows:
        user = r["messages"][1]["content"]
        title, description = user.split("\nPRICE:", 1)[0].removeprefix("TITLE: "), user.split("\nDESCRIPTION:\n", 1)[1]
        listings.append(json.dumps(dict(title=title, description=description, price=r["meta"]["price"], field=r["meta"]["czynsz_field"])))
    out = subprocess.run(["node", str(ROOT / "rules_predict.ts")], input="\n".join(listings), capture_output=True, text=True, check=True)
    return dict(zip((r["id"] for r in rows), out.stdout.split("\n"), strict=True))


def big_misses(name: str, rows: list[dict], preds: dict[str, dict | None]) -> None:
    off = [target_total(preds[r["id"]]) - r["meta"]["total"] for r in rows if preds[r["id"]]]
    print(f"{name:14} off by >100 zł: {sum(abs(d) > 100 for d in off)}, too low by >100 zł: {sum(d < -100 for d in off)}"
          f" (unparsed answers skipped: {len(rows) - len(off)})")


def compare(rows: list[dict], path: pathlib.Path) -> None:
    """Listing by listing against a model's saved answers."""
    lines = [json.loads(l) for l in path.read_text(encoding="utf-8").split("\n") if l]
    model = {str(d["id"]): parse_student_json(d["content"]) for d in lines}
    rules = {i: json.loads(p) for i, p in predict(rows).items()}
    naive = {i: json.loads(p) for i, p in make_naive_baseline(rows).items()}
    for name, preds in (("price + field", naive), ("regex", rules), ("model", model)):
        big_misses(name, rows, preds)
    for name, f in (("total", target_total), ("badge", badge_tuple)):
        hits = []
        for r in rows:
            m, x, want = model[r["id"]], rules[r["id"]], f(r["meta"]["target"])
            hits.append((bool(m) and f(m) == want, f(x) == want, bool(m) and f(m) == f(x)))
        only_m, only_x = sum(m and not x for m, x, _ in hits), sum(x and not m for m, x, _ in hits)
        n = only_m + only_x
        p = min(1.0, 2 * sum(math.comb(n, i) for i in range(min(only_m, only_x) + 1)) / 2**n)
        agree = [m for m, _, same in hits if same]
        apart = [m for m, _, same in hits if not same]
        print(f"{name}: only model right {only_m}, only regex right {only_x}, exact McNemar p={p:.3f}; "
              f"agree {len(agree)}, right {sum(agree)}; disagree {len(apart)}, model right {sum(apart)}")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("split", choices=["train", "val", "test"])
    p.add_argument("--misses", type=int, default=0)
    p.add_argument("--compare", type=pathlib.Path, help="a model's test_preds.jsonl (test split only)")
    args = p.parse_args()
    if args.compare and args.split != "test":
        p.error("--compare needs the test split")
    rows = load_test_rows(ROOT / "data" / "sft_deepseek" / f"{args.split}.jsonl")
    preds = predict(rows)
    for name, pr in (("price + field", make_naive_baseline(rows)), ("regex", preds)):
        rep = score_predictions(rows, pr)
        print(f"{name:14} n={rep['n']} total {rep['total_ok']} ({rep['total_pct']}%)  badge {rep['badge_ok']} ({rep['badge_pct']}%)  {rep['fields']}")
    if args.compare:
        compare(rows, args.compare)
    by_id = {r["id"]: r for r in rows}
    for m in rep["mismatches"][: args.misses]:
        r = by_id[m["id"]]
        d = r["messages"][1]["content"].split("DESCRIPTION:\n")[1]
        print(f"\n## {m['id']} price {r['meta']['price']} field {r['meta']['czynsz_field']}\n got  {m['pred']}\n want {m['expected']}")
        spans: list[list[int]] = []
        for k in re.finditer(r"\d ?(?:zł|zl|pln)|zużyci|licznik|w cenie|wliczon|prąd|media", d, re.I):
            a, b = max(0, k.start() - 60), min(len(d), k.end() + 40)
            if spans and a <= spans[-1][1]:
                spans[-1][1] = b
            else:
                spans.append([a, b])
        print(" " + " | ".join(d[a:b] for a, b in spans)[:600])


if __name__ == "__main__":
    main()
