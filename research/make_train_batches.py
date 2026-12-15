"""Split collected listings into batches for the teachers to label.

Usage: python3 -I research/make_train_batches.py [batch-size=50] [limit=5000]
Writes research/data/train/in_NNN.json (gitignored). Leaves out the test set and the Kraków eval
listings, and any listing whose text matches one of them: agencies repost the same flat, and a
copy in training would leak the test answer.
"""
import hashlib
import random
import html
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).parent
DATA = ROOT / "data"


def clean(d: str) -> str:
    return re.sub(r"\s+", " ", re.sub("<[^>]+>", " ", html.unescape(d or ""))).strip()


def text_key(a: dict) -> str:
    """Same flat posted twice: same description once case, spaces and digits-only noise are gone."""
    t = re.sub(r"[^a-ząćęłńóśźż0-9]+", "", clean(a["description"]).lower())
    return hashlib.sha1(t.encode()).hexdigest()


def czynsz_field(a: dict) -> float | None:
    p = {x["key"]: x["normalizedValue"] for x in a["params"]}
    f = p.get("rent")
    f = float(f) if f not in (None, "") else None
    # Mirrors usableRentField in src/olx-state.ts: a field at or above the price is a repeated price or a typo.
    return None if f is not None and f >= a["price"]["regularPrice"]["value"] else f


def main() -> None:
    size = int(sys.argv[1]) if len(sys.argv) > 1 else 50
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else 5000
    ads: dict[str, tuple[str, dict]] = {}
    for p in sorted((DATA / "listings").glob("*.jsonl")):
        for line in p.read_text().split("\n"):
            if line:
                a = json.loads(line)
                ads.setdefault(str(a["id"]), (p.stem, a))
    held = set(json.loads((ROOT / "testset_ids.json").read_text()))
    kr = DATA / "ads.json"
    if kr.exists():
        held |= {str(a["id"]) for a in json.loads(kr.read_text())}
    held_text = {text_key(a) for i, (_, a) in ads.items() if i in held}

    seen_text, rows, skipped = set(), [], {"held": 0, "copy of held": 0, "duplicate": 0, "no price": 0}
    for i, (city, a) in ads.items():
        k = text_key(a)
        reason = ("held" if i in held else "copy of held" if k in held_text else "duplicate" if k in seen_text
                  else "no price" if not (a.get("price") or {}).get("regularPrice") else None)
        if reason:
            skipped[reason] += 1
            continue
        seen_text.add(k)
        rows.append({"id": i, "city": city, "title": a["title"], "price": a["price"]["regularPrice"]["value"],
                     "czynsz_field": czynsz_field(a), "description": clean(a["description"])})

    # Shuffled so every batch mixes cities; the seed keeps batch files stable across reruns.
    random.Random(20261215).shuffle(rows)
    rows = rows[:limit]
    out = DATA / "train"
    out.mkdir(exist_ok=True)
    for old in out.glob("in_*.json"):
        old.unlink()
    for b in range(0, len(rows), size):
        (out / f"in_{b // size:03d}.json").write_text(json.dumps(rows[b:b + size], ensure_ascii=False, indent=1))
    print(f"{len(rows)} training listings in {(len(rows) + size - 1) // size} batches; skipped {skipped}")


if __name__ == "__main__":
    main()
