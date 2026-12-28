"""Regex/keyword baseline: how far do rules get without a model? (Written by an LLM.)

Reads the same input as the students (title, price, czynsz field, flattened description) and
is scored by the same scorer. Tune on train/val (teacher labels) only; test is for the final run.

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
import sys

ROOT = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "train"))
from eval_student import (  # noqa: E402
    badge_tuple, load_test_rows, make_naive_baseline, parse_student_json, score_predictions, target_total)

I = re.IGNORECASE
NUM = r"\d{1,3}(?:[ .\u00a0\u202f]\d{3})+(?!\d)|\d{2,5}(?!\d)"
CUR = r"(?:zł\w*|zl\b|pln\b|,-)"
# An amount, optionally a range ("1100-1200 zł", "750/780 zł"): the higher end counts.
MONEY = re.compile(
    rf"(?<!\d)(?<!\d[.,])(?P<a>{NUM})(?P<dec>,\d{{1,2}}(?!\d)|\.\d{{2}}(?!\d))?"
    rf"(?:\s*(?:{CUR})?\s*(?:-|–|/|do)\s*(?P<b>{NUM})(?:,\d{{1,2}}(?!\d))?)?\s*(?P<cur>{CUR})?", I)

# Label words. The one closest to the amount wins.
KINDS = {
    "deposit": r"kaucj\w*|depozyt\w*|deposit",
    "once": r"prowizj\w*|rezerwac\w*|notari\w*|jednorazow\w*|commission|reservation|sprzątani\w+ końcow\w+",
    "total": r"razem|łącznie|łączn\w+|w sumie|suma|całkowit\w*|całość|total\b",
    "optional": r"nieobowiązk\w*|dobrowoln\w*|do wynajmu|wynajęcia|wynająć|do wykupienia|additional|opcj\w*|możliwoś\w*|ewentualn\w*|do wynajęcia|dodatkow\w+ płatn\w+|za dodatkową opłatą|za dopłatą|dostępn\w+ miejsc\w+|"
                r"drug\w+ osob\w*|kolejn\w+ osob\w*|za zwierz\w*|zwierzę|optional\w*|second person|pet\b",
    "parking": r"miejsc\w* (?:w|na) (?:\w+ )?(?:garaż|parking|postoj)\w*|parking\w*|postojow\w*|garaż\w*|komórk\w+ lokatorsk\w+|\bMP\b",
    "admin": r"czynsz\w*\s*(?:\w+\s+){0,2}?(?:adm\w*|do (?:spółdz|wspól|admin)\w*|dla (?:spółdz|wspól|admin)\w*|spółdz\w*|eksploat\w*)|"
             r"(?:opł\w+|koszt\w*)\s*(?:adm\w*|eksploat\w*|czynszow\w*|stał\w+|miesięczn\w+ adm\w*)|administrac\w*|spółdzielni\w*|wspólnot\w*|"
             r"czynsz\w* (?:dodatkow|spółdz|wspóln)\w*|(?:opł\w+|koszty) (?:do|dla) (?:spółdz|wspól|adm|zgm|tbs|sm)\w*|\badm\b|dodatkow\w+ czynsz\w*|service (?:charge|fee)s?|administrat\w+(?: rent| fees?)?|admin\w* fees?",
    "rent": r"czynsz\w* (?:za )?(?:naj\w*|wynaj\w*)|odstępn\w*|(?:cena|koszt|opłata|kwota|za)\s*(?:za )?(?:naj\w+|wynaj\w+|mieszkani\w+)|(?:czynsz|opłata) (?:podstawow|dla właściciel)\w*|opłata podstawowa|\bnajem\b|\bwynajem\b|"
            r"\bnajmu\b|cena|dla właściciela|\brent\b|price",
    "advance": r"zaliczk\w*(?: na)?(?: \w+)?|ryczałt\w*",
    "fixed": r"śmieci\w*|odpad\w*|internet\w*|telewizj\w*|wi-?fi",
    "utility": r"prąd\w*|energi\w*|elektryczn\w*|\bgaz\w*|\bwod\w+|ogrzewani\w*|electricity|\bwater\b|\bgas\b",
    "media": r"\bmedia\w*|\bopłat\w*|rachunk\w*|utilities",
    "czynsz": r"czynsz\w*",
}
KIND_RE = re.compile("|".join(f"(?P<{k}>{v})" for k, v in KINDS.items()), I)
INCLUDED = re.compile(
    r"w tym czynsz|nie ma (?:żadnych )?dodatkow|brak (?:dodatkow\w+ )?opłat|(?:wraz )?z opłatami(?! dodat)|(?:0|zero) (?:zł )?czynsz|czynsz\w*[^.\d]{0,25}\b0 ?zł|uwzględnia opłat|"
    r"bezczynszow|bez czynsz|brak czynszu|czynsz\w*[^.\d]{0,30}(?:w cenie|wliczon|zawart)|(?:w cen\w+|zawiera|wliczon\w*|obejmuje)[^.\d]{0,40}(?:czynsz|opłat\w* adm|administrac)|"
    r"(?:zł|zl|pln)[^.\d+]{0,20}(?:z|wraz z|ze) (?:wszystkimi )?(?:opłatami|czynszem|mediami)|"
    r"(?:wszystkie|wszelkie) opłaty (?:w cenie|wliczone)|media w cenie|(?:zawiera|obejmuje) wszystk", I)
UTIL = (r"(?:prąd\w*|prad\b|energi\w*|gaz\b|gazu\b|wod[aęy]\b|medi[aó]\w*|ogrzewani\w*|licznik\w*|światł\w*|rachunk\w*|"
        r"electricity|utilities)")
# Said outright: usage decides.
USAGE = re.compile(r"zużyci|zuzyci|licznik(?:ów|owe|a|i|owo)\b|opomiarow|wskaza\w+|wg\.? (?:faktur|rachunk)|według (?:faktur|rachunk|stawek)|consumption|usage", I)
# Implied: a utility on top of the listed costs.
ON_TOP = re.compile(
    rf"\+\s*(?:(?:opłat\w*|koszt\w*)\s*[/(]?\s*(?:za )?)?(?:\w+ i )?{UTIL}|(?:plus|oraz)\s*(?:opłat\w* (?:za )?)?{UTIL}|"
    rf"dodatkow\w*[\s:(]*(?:\w+ ){{0,3}}{UTIL}|{UTIL}(?: \w+){{0,3}} dodatkow\w*|"
    rf"(?:oprócz|poza|bez) (?:opłat za )?{UTIL}|{UTIL}[^.\d]{{0,25}}(?:płatn\w+ osobno|osobno|po stronie najemcy)|"
    rf"(?:dochodz\w+|doliczyć|opłaty za)[^.\d]{{0,30}}{UTIL}|"
    rf"(?:zł|zl|pln|mies\w*|mc|m-c)\.?\s*[,;•*\-–]*\s*(?:prąd|energia elektryczna|gaz)\b|"
    rf"(?:prąd|prad|gaz|energia elektryczna|energia)\s*[:(/–-]*\s*(?:ok\w*\.?|ca\.?|około|to|średnio)*\s*\d{{2,3}}", I)
FIXED = re.compile(r"(?:bez względu na|niezależn\w+ od|nie są zależne od)[^.]{0,40}?(?:zużyci\w*|pory roku)|regardless of[^.]{0,30}(?:usage|consumption)", I)
# "media 400 zł", "opłaty za media: 640 zł": a fixed sum, nothing metered about it.
MEDIA_SUM = re.compile(r"(?:\+\s*|plus\s*)?(?:\w+ )?(?:opłat\w*|koszt\w*)?\s*(?:za|na)?\s*medi\w+\s*[:\-–(]*\s*\d{3}", I)
ADVANCE = re.compile(rf"(?:zaliczk\w*|ryczałt\w*|w tym|zawiera\w*|obejmuj\w*|wliczon\w*|w cenie)[^.\d+]{{0,60}}", I)


SKIP_AFTER = re.compile(r"[/\s]*(?:przy |dla |za )?(?:2|dw\w+)\s*os|[/\s]*(?:na |za )?rok|[/\s]*rocznie", I)
_PARK = r"(?:parking|postojow|garaż|garaz)\w*"
_OPT = r"(?:opcj\w*|możliwoś\w*|dodatkow\w+ opłat\w*|nieobowiązk\w*|chętnych|do wynajęcia|wynająć|dokupi\w*)"
PARKING_OPTION = re.compile(rf"{_OPT}[^.\d]{{0,60}}{_PARK}|{_PARK}[^.\d]{{0,40}}{_OPT}", I)


def to_int(s: str) -> int:
    return int(re.sub(r"\D", "", s))


def amounts(text: str, price: float) -> list[dict]:
    """Every money-like number with the kind of its closest label."""
    out, prev_end = [], 0
    ms = [m for m in MONEY.finditer(text)
          if m["cur"] or re.search(r"(?:\+|czynsz\w*|adm\w*|kaucja|najmu|cena|opłaty)\s*[:\-–]?\s*(?:ok\.?|około)?\s*$", text[:m.start()][-30:], I)]
    for i, m in enumerate(ms):
        a = to_int(m["a"]) + (int(m["dec"][1:].ljust(2, "0")) >= 50 if m["dec"] else 0)
        b = to_int(m["b"]) if m["b"] else 0
        v = b if a < b <= 2 * a else a
        nxt = ms[i + 1].start() if i + 1 < len(ms) else len(text)
        before = text[max(prev_end, m.start() - 110):m.start()]
        after = text[m.end():min(nxt, m.end() + 45)]
        # A label after the amount only counts inside the same item.
        after = re.split(r"[+,;•*|]|\.\s|\s[-–]\s(?=\w+ ?\w* ?:)|\s(?:oraz|plus|kaucja|czynsz \w+:)", after.lstrip(" -–("), maxsplit=1)[0]
        item = re.split(r"\.\s(?=[A-ZŁŚŻ])|[;•*]", before)[-1]
        bare = re.sub(r"\([^()]*\)", " ", item)
        kb = list(KIND_RE.finditer(bare)) or list(KIND_RE.finditer(item))
        ka = KIND_RE.search(after)
        kind = kb[-1].lastgroup if kb else (ka.lastgroup if ka else "")
        label_after = bool(ka and ka.start() <= 2 and not kb)
        kinds = [k.lastgroup for k in kb]
        if kind in ("utility", "fixed", "media", "advance", "czynsz"):
            kind = "admin" if "admin" in kinds else "advance" if "advance" in kinds else kind
        # "+ 500 zł czynsz": after a plus with nothing between, the label follows.
        if ka and re.search(r"(?:\+|plus|oraz|\bi)\s*(?:ok\.?|około)?\s*$", before, I):
            kind = ka.lastgroup
        # "500 zł czynsz administracyjny 300 zł zaliczka na prąd": the label right after an amount
        # belongs to it, so it cannot also label the next amount.
        elif ka and ka.start() <= 2 and kb and i and out[-1]["label_after"] and prev_end >= m.start() - 110 and re.fullmatch(
                r"[^\d,;:.+•*]{0,45}", text[prev_end:m.start()]):
            kind = ka.lastgroup
            label_after = True
        part = bool(re.search(r"(?:w tym|zawiera\w*|wlicz\w*)[^+\d]{0,25}$", before, I))
        out.append({"v": v, "kind": kind, "part": part, "label_after": label_after,
                    "before": before, "after": after})
        prev_end = m.end()
    return out


def extract(text: str, price: float, field: float | None) -> dict:
    price = round(price)
    am = amounts(text, price)
    field = round(field) if field and field >= 20 else None

    NO_FEE = re.search(r"brak (?:opłat\w* adm|czynszu)|bez czynszu|bezczynszow|czynsz\w* adm\w*\s*[:\-–]?\s*(?:brak|0 ?zł)", text, I)
    # Rent: a labelled rent if the text never repeats the price.
    rent = price
    rents = [a["v"] for a in am if a["kind"] == "rent" and 0.55 * price <= a["v"] <= 1.6 * price]
    if rents and price not in rents:
        rent = rents[0]
        if field and abs(rent - price - field) <= 1:
            rent = price

    # Admin: an explicit admin label, then plain "czynsz", then a lone media amount, then the field.
    def fee(a: dict) -> bool:
        return 50 <= a["v"] < 1.1 * price and a["v"] != price and not a["part"]
    explicit = [a["v"] for a in am if a["kind"] == "admin" and fee(a)]
    plain = [a["v"] for a in am if a["kind"] == "czynsz" and fee(a)]
    media = [a["v"] for a in am if a["kind"] == "media" and fee(a)]
    included = bool(INCLUDED.search(text) or re.search(r"bez (?:żadnych )?dodatkowych (?:kosztów|opłat)", text, I))
    status, admin = "unknown", 0
    for group in (explicit, plain, media):
        if group:
            status, admin = "stated", (field if field in group else group[0])
            if group is explicit and len(group) > 1 and re.search(r"\blat[oe]\w*|\bzim\w+|sezon\w* grzew|w sezonie", text, I):
                admin = max(group)
            break
    else:
        if NO_FEE:
            status = "none"
        elif field:
            status, admin = "stated", field
        elif included:
            status = "none"

    # Extras: advances, waste, internet, tied parking, and media next to a separate admin fee.
    extras: list[int] = []
    for a in am:
        v = a["v"]
        if v in extras or v == admin or v == rent or v >= 0.5 * price or v < 10 or a["part"]:
            continue
        ctx = a["before"] + " " + a["after"]
        if re.search(KINDS["optional"], ctx, I) or SKIP_AFTER.match(a["after"]):
            continue
        if a["kind"] == "parking" and PARKING_OPTION.search(text):
            continue
        if a["kind"] in ("advance", "fixed") or (a["kind"] == "parking") or (a["kind"] == "media" and (explicit or plain)):
            if a["kind"] == "media" and re.search(r"zużyci|licznik|ok\.|około|szacun|średni", ctx, I):
                continue
            extras.append(v)

    plain_text = re.sub(r"zaliczk\w* na (?:poczet )?zużyci\w*", "zaliczka", FIXED.sub(" ", text), flags=I)
    plain_text = MEDIA_SUM.sub(" ", plain_text)
    metered = bool(USAGE.search(plain_text) or ON_TOP.search(ADVANCE.sub(" ", plain_text)))

    deposit = next((a["v"] for a in am if a["kind"] == "deposit" and a["v"] >= 300), None)
    if deposit is None:
        if re.search(r"kaucj\w*[^.]{0,50}(?:dwukrotno|dwóch|dwu)", text, I):
            deposit = 2 * rent
        elif re.search(r"kaucj\w*[^.]{0,50}(?:jednomiesięczn|równowarto|jednokrotno|jednego|wysokości (?:czynszu|odstępnego))", text, I):
            deposit = rent
    return {"rent": rent, "admin_status": status, "admin": admin, "extras": extras,
            "metered": metered, "deposit": deposit}


def predict(row: dict) -> dict:
    user = row["messages"][1]["content"]
    title, desc = user.split("\nPRICE:", 1)[0].removeprefix("TITLE: "), user.split("\nDESCRIPTION:\n", 1)[1]
    return extract(f"{title}. {desc}", row["meta"]["price"], row["meta"]["czynsz_field"])


def big_misses(name: str, rows: list[dict], preds: dict[str, dict | None]) -> None:
    off = [target_total(preds[r["id"]]) - r["meta"]["total"] for r in rows if preds[r["id"]]]
    print(f"{name:14} off by >100 zł: {sum(abs(d) > 100 for d in off)}, too low by >100 zł: {sum(d < -100 for d in off)}"
          f" (unparsed answers skipped: {len(rows) - len(off)})")


def compare(rows: list[dict], path: pathlib.Path) -> None:
    """Listing by listing against a model's saved answers."""
    lines = [json.loads(l) for l in path.read_text(encoding="utf-8").split("\n") if l]
    model = {str(d["id"]): parse_student_json(d["content"]) for d in lines}
    rules = {r["id"]: predict(r) for r in rows}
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
    preds = {r["id"]: json.dumps(predict(r)) for r in rows}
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
        for k in re.finditer(r"\d ?(?:zł|zl|pln)|zużyci|licznik|w cenie|wliczon|prąd|media", d, I):
            a, b = max(0, k.start() - 60), min(len(d), k.end() + 40)
            if spans and a <= spans[-1][1]:
                spans[-1][1] = b
            else:
                spans.append([a, b])
        print(" " + " | ".join(d[a:b] for a, b in spans)[:600])


if __name__ == "__main__":
    main()
