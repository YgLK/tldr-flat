"""Split the collected listings into a held-out test set and draft labels for human review.

Usage: python3 -I research/draft_labels.py <openrouter-key-file> [n=150] [model=anthropic/claude-sonnet-5.5]
- Test ids: n listings drawn with a fixed seed, evenly across cities -> research/testset_ids.json (committed; ids only).
- Drafts:   one extraction per test listing with the full quoted prompt -> research/data/testset_drafts.json (gitignored).
The draft model must not be the teacher that labels the training data, so its habits don't leak into the test.
"""
import concurrent.futures as cf
import html
import json
import pathlib
import random
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).parent
DATA = ROOT / "data"
sys.path.insert(0, str(ROOT))
from prompts import PROMPT  # noqa: E402

KEY = pathlib.Path(sys.argv[1]).read_text().strip()
N = int(sys.argv[2]) if len(sys.argv) > 2 else 150
MODEL = sys.argv[3] if len(sys.argv) > 3 else "anthropic/claude-sonnet-5.5"


def clean(d: str) -> str:
    return re.sub(r"\s+", " ", re.sub("<[^>]+>", " ", html.unescape(d or ""))).strip()


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip().lower()


def load_listings() -> dict[str, list[dict]]:
    return {p.stem: [json.loads(l) for l in p.read_text().split("\n") if l] for p in sorted((DATA / "listings").glob("*.jsonl"))}


def split(by_city: dict[str, list[dict]]) -> list[str]:
    rng = random.Random(20261215)
    per = N // len(by_city)
    ids = []
    for city, ads in by_city.items():
        usable = [a for a in ads if a["price"].get("regularPrice")]
        ids += [str(a["id"]) for a in rng.sample(usable, per)]
    return ids


def user_message(a: dict) -> str:
    p = {x["key"]: x["normalizedValue"] for x in a["params"]}
    return f"TITLE: {a['title']}\nPRICE: {a['price']['regularPrice']['value']} zł\nFIELD czynsz (dodatkowo): {p.get('rent')}\nDESCRIPTION:\n{clean(a['description'])}"


def ask(a: dict) -> dict:
    body = json.dumps({"model": MODEL, "temperature": 0, "max_tokens": 1200, "reasoning": {"enabled": False}, "response_format": {"type": "json_object"},
                       "messages": [{"role": "system", "content": PROMPT}, {"role": "user", "content": user_message(a)}]}).encode()
    req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", body,
                                 {"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    j = json.load(urllib.request.urlopen(req, timeout=180))
    txt = re.sub(r"^```(json)?|```$", "", j["choices"][0]["message"]["content"].strip()).strip()
    return {"raw": json.loads(txt), "usd": j.get("usage", {}).get("cost", 0)}


def draft(a: dict) -> dict:
    """Turn the quoted extraction into the flat label shape, and flag what a reviewer should look at."""
    price = a["price"]["regularPrice"]["value"]
    src = norm(f"{a['title']} PRICE: {price} zł {clean(a['description'])}")
    ok = lambda q: q in (None, "FIELD", "PRICE") or norm(q) in src
    try:
        r = ask(a)
    except Exception as e:
        return {"error": str(e)[:200], "flags": ["draft failed"], "usd": 0}
    x, flags = r["raw"], []
    base = x.get("base_rent") or {}
    adm = x.get("admin") or {}
    rent = base.get("pln") if isinstance(base.get("pln"), (int, float)) else price
    status = adm.get("kind") if adm.get("kind") in ("stated", "none", "unknown") else "unknown"
    admin = adm.get("pln") if status == "stated" and isinstance(adm.get("pln"), (int, float)) else 0
    extras = [{"label": e.get("label", ""), "pln": e["pln"], "quote": e.get("quote")}
              for e in x.get("fixed_extras") or [] if e.get("mandatory") and isinstance(e.get("pln"), (int, float))]
    metered = bool(x.get("metered"))
    quotes = [base.get("quote"), adm.get("quote") if status == "stated" else None] + [e["quote"] for e in extras]
    if not all(ok(q) for q in quotes):
        flags.append("a quote is not in the listing")
    if rent != price:
        flags.append("rent differs from listing price")
    if status == "unknown":
        flags.append("admin fee unknown")
    return {"rent": rent, "admin_status": status, "admin": admin, "extras": extras, "metered": metered,
            "admin_quote": adm.get("quote"), "rent_quote": base.get("quote"), "flags": flags, "usd": r["usd"]}


def main() -> None:
    by_city = load_listings()
    ids_file = ROOT / "testset_ids.json"
    ids = json.loads(ids_file.read_text()) if ids_file.exists() else split(by_city)
    ids_file.write_text(json.dumps(ids, indent=0) + "\n")
    ads = {str(a["id"]): {**a, "_city": c} for c, lst in by_city.items() for a in lst}
    out_file = DATA / "testset_drafts.json"
    done = json.loads(out_file.read_text()) if out_file.exists() else {}
    todo = [i for i in ids if i not in done or "error" in done[i]]
    with cf.ThreadPoolExecutor(8) as ex:
        for i, d in zip(todo, ex.map(lambda i: draft(ads[i]), todo)):
            done[i] = d
    out_file.write_text(json.dumps(done, ensure_ascii=False, indent=1))
    usd = sum(d.get("usd") or 0 for d in done.values())
    flagged = sum(1 for d in done.values() if d["flags"])
    print(f"{len(ids)} test listings, {len(todo)} drafted now, {flagged} flagged for a closer look, ${usd:.3f} total")


if __name__ == "__main__":
    main()
