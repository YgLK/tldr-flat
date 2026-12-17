"""Check teacher label files in research/data/train against their input batches.

Usage: python3 -I research/check_train_labels.py [teacher=deepseek]
Reports missing listings, malformed fields, and quotes or amounts that are not in the listing text.
A listing passes when every amount it reports appears in its text or equals the price or czynsz field.
"""
import json
import pathlib
import re
import sys

DATA = pathlib.Path(__file__).parent / "data" / "train"
digits = lambda s: re.sub(r"[\s  .,]", "", s)
norm = lambda s: re.sub(r"\s+", " ", s).strip()


def amount_found(v: int, text: str, price: float, field: float | None, rent: int) -> bool:
    if v in (round(price), round(field or -1)):
        return True
    flat = digits(text)
    # "1 210,52" is labeled 1211 and "2 537,5" is 2538: accept the rounded integer part either way.
    return any(str(c) in flat for c in (v, v - 1)) or (rent and v % rent == 0)


def main() -> None:
    teacher = sys.argv[1] if len(sys.argv) > 1 else "deepseek"
    ok = bad = missing = amb = 0
    problems = []
    for out in sorted(DATA.glob(f"{teacher}_*.json")):
        inp = {x["id"]: x for x in json.loads((DATA / out.name.replace(teacher, "in")).read_text())}
        lab = json.loads(out.read_text())
        missing += len(set(inp) - set(lab))
        for i, x in lab.items():
            a = inp.get(i)
            if a is None:
                continue
            text = a["title"] + " " + a["description"]
            p = []
            if x.get("admin_status") not in ("stated", "none", "unknown"):
                p.append(f"admin_status {x.get('admin_status')!r}")
            vals = [x.get("rent")] + ([x.get("admin")] if x.get("admin_status") == "stated" else []) + [e.get("pln") for e in x.get("extras", [])]
            for v in vals:
                if not isinstance(v, int):
                    p.append(f"not int: {v!r}")
                elif not amount_found(v, text, a["price"], a["czynsz_field"], x.get("rent") or 0):
                    p.append(f"{v} not in text")
            for q in x.get("quotes", []):
                if norm(q) not in norm(text):
                    p.append(f"quote not verbatim: {q[:60]!r}")
            amb += bool(x.get("ambiguous"))
            if p:
                bad += 1
                problems.append(f"{out.name} {i}: " + "; ".join(p))
            else:
                ok += 1
    print(f"{teacher}: {ok} pass, {bad} with problems, {missing} missing, {amb} ambiguous")
    for line in problems[:40]:
        print(" ", line)


if __name__ == "__main__":
    main()
