"""Score candidate teachers on the human-labeled test set through OpenRouter.

Usage: python3 -I research/teacher_candidates.py <openrouter-key-file> <model[,model...]> [--limit N] [--workers N]

Each model gets the same instructions the agent teachers had (research/data/train/TASK.md, adapted to one
listing per call) with docs/extraction-spec.md in full as the system prompt, and returns the training-label
format. Answers go to research/data/review/cand_<model>.json (resumable); scores follow review/compare.py:
the 145 non-ambiguous test listings against research/data/testset_labels.json.

Only third-party hosts serve the requests: the model makers' own APIs carry their own terms on top of the
weights' licence.
"""
import concurrent.futures as cf
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
DATA = ROOT / "data"
REVIEW = DATA / "review"
SPEC = (ROOT.parent / "docs" / "extraction-spec.md").read_text(encoding="utf-8")
FIRST_PARTY = ["DeepSeek", "Xiaomi", "Z.AI", "Alibaba"]

SYSTEM = f"""You label Polish OLX flat-rental listings as training data. The extraction spec below is the only authority: follow its "Labeling rules" section literally, including the worked examples.

The listing comes as JSON: id, city, title, price, czynsz_field, description. czynsz_field is OLX's "Czynsz (dodatkowo)" field; null means missing or already discarded as implausible.

Decide:
- rent (int zł), admin_status ("stated" | "none" | "unknown"), admin (int, 0 unless stated)
- extras: list of {{"label": str, "pln": int}}, fixed mandatory monthly costs only
- metered (bool), deposit (int or null)
- ambiguous (bool): only if the text truly contradicts itself and no spec rule settles it
- note: short English reason when anything is non-obvious, else ""
- quotes: the verbatim text fragments (copied exactly from title/description) that justify each amount you report
Round every amount to whole złoty. Never compute an amount by subtraction.

Return ONLY one JSON object: {{"rent":..., "admin_status":..., "admin":..., "extras":[...], "metered":..., "deposit":..., "ambiguous":..., "note":"...", "quotes":[...]}}

<spec>
{SPEC}
</spec>"""


def load_inputs() -> list[dict]:
    rows = []
    for p in sorted(REVIEW.glob("in_*.json")):
        city = p.stem[3:]
        for a in json.loads(p.read_text(encoding="utf-8")):
            rows.append({"id": a["id"], "city": city, "title": a["title"], "price": a["price"],
                         "czynsz_field": a["czynsz_field"], "description": a["description"]})
    return rows


def parse(text: str) -> dict:
    t = re.sub(r"<think>[\s\S]*?</think>", "", text or "").strip()
    t = re.sub(r"^```(?:json)?|```$", "", t).strip()
    if not t.startswith("{"):
        t = t[t.find("{"): t.rfind("}") + 1]
    return json.loads(t)


def ask(key: str, model: str, listing: dict) -> dict:
    body = json.dumps({
        "model": model,
        "temperature": 0,
        "max_tokens": 16000,
        "reasoning": {"effort": "medium"},
        "provider": {"ignore": FIRST_PARTY},
        "usage": {"include": True},
        "messages": [{"role": "system", "content": SYSTEM},
                     {"role": "user", "content": json.dumps(listing, ensure_ascii=False)}],
    }).encode()
    last = ""
    for attempt in range(4):
        try:
            req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", body,
                                         {"Authorization": "Bearer " + key, "Content-Type": "application/json"})
            j = json.load(urllib.request.urlopen(req, timeout=300))
            if "error" in j:
                raise RuntimeError(str(j["error"])[:200])
            msg = j["choices"][0]["message"]
            label = parse(msg.get("content") or "")
            return {**label, "_usd": (j.get("usage") or {}).get("cost", 0), "_provider": j.get("provider")}
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}: {e.read()[:200]!r}"
        except Exception as e:  # noqa: BLE001 - network, JSON and provider errors are all retried
            last = str(e)[:200]
        time.sleep(2 * (attempt + 1))
    return {"_error": last, "_usd": 0}


def tot(x: dict) -> int:
    return round((x.get("rent") or 0) + ((x.get("admin") or 0) if x.get("admin_status") == "stated" else 0)
                 + sum(round(e["pln"]) for e in x.get("extras", []) if isinstance(e, dict) and isinstance(e.get("pln"), (int, float))))


def score(model: str, answers: dict, labels: dict, ids: list[str]) -> dict:
    keep = [i for i in ids if not labels[i]["ambiguous"]]
    ok = [i for i in keep if i in answers and "_error" not in answers[i]]
    H = labels
    t = sum(tot(answers[i]) == tot(H[i]) for i in ok)
    full = sum(tot(answers[i]) == tot(H[i]) and answers[i].get("admin_status") == H[i]["admin_status"]
               and bool(answers[i].get("metered")) == H[i]["metered"] for i in ok)
    dep = sum((answers[i].get("deposit") or None) == (H[i]["deposit"] or None) for i in ok)
    usd = sum(a.get("_usd") or 0 for a in answers.values())
    n = len(keep)
    return {"model": model, "n": n, "answered": len(ok), "total": t / n, "badge": full / n, "deposit": dep / n, "usd": usd}


def main() -> None:
    args = sys.argv[1:]
    key = pathlib.Path(args[0]).read_text().strip()
    models = args[1].split(",")
    limit = int(args[args.index("--limit") + 1]) if "--limit" in args else None
    workers = int(args[args.index("--workers") + 1]) if "--workers" in args else 8
    labels = json.loads((DATA / "testset_labels.json").read_text(encoding="utf-8"))
    rows = [r for r in load_inputs() if r["id"] in labels]
    if limit:
        rows = rows[:limit]
    ids = [r["id"] for r in rows]
    results = []
    for model in models:
        out = REVIEW / f"cand_{model.replace('/', '_')}.json"
        answers = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
        todo = [r for r in rows if r["id"] not in answers or "_error" in answers[r["id"]]]
        t0 = time.time()
        with cf.ThreadPoolExecutor(workers) as ex:
            for r, a in zip(todo, ex.map(lambda r: ask(key, model, r), todo)):
                answers[r["id"]] = a
        out.write_text(json.dumps(answers, ensure_ascii=False, indent=1), encoding="utf-8")
        s = score(model, {i: answers[i] for i in ids if i in answers}, labels, ids)
        errors = sorted({answers[i]["_error"][:80] for i in ids if "_error" in answers.get(i, {})})
        print(f"{model:40} n={s['n']} answered {s['answered']}  total {s['total']:.1%}  badge {s['badge']:.1%}  "
              f"deposit {s['deposit']:.1%}  ${s['usd']:.3f}  ({time.time() - t0:.0f}s){'  errors: ' + '; '.join(errors) if errors else ''}",
              flush=True)
        results.append(s)


if __name__ == "__main__":
    main()
