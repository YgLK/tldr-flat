"""Build the local labeling page for the held-out test set.

Usage: python3 -I research/make_label_page.py   -> research/data/label.html (gitignored: contains listing text)
Open it in a browser, confirm or fix each draft, then "Export" downloads testset_labels.json.
Labels survive reloads (localStorage). The label shape matches the simple task:
  { rent, admin_status: stated|none|unknown, admin, extras: [{label, pln}], metered, ambiguous, note }
and the fixed monthly total is rent + (admin if stated) + sum(extras).
"""
import html
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).parent
DATA = ROOT / "data"


def clean(d: str) -> str:
    return re.sub(r"\s+", " ", re.sub("<[^>]+>", " ", html.unescape(d or ""))).strip()


def main() -> None:
    ids = json.loads((ROOT / "testset_ids.json").read_text())
    drafts = json.loads((DATA / "testset_drafts.json").read_text())
    ads = {}
    for p in sorted((DATA / "listings").glob("*.jsonl")):
        for line in p.read_text().split("\n"):
            if line:
                a = json.loads(line)
                ads[str(a["id"])] = (p.stem, a)
    items = []
    for i in ids:
        city, a = ads[i]
        params = {x["key"]: x["normalizedValue"] for x in a["params"]}
        d = drafts[i]
        items.append({
            "id": i, "city": city, "url": a["url"], "title": a["title"],
            "price": a["price"]["regularPrice"]["value"], "rentField": params.get("rent"),
            "description": clean(a["description"]),
            "draft": {"rent": d.get("rent"), "admin_status": d.get("admin_status", "unknown"), "admin": d.get("admin", 0),
                      "extras": [{"label": e["label"], "pln": e["pln"]} for e in d.get("extras", [])],
                      "metered": d.get("metered", False)},
            "flags": d.get("flags", []),
        })
    page = (ROOT / "label_template.html").read_text().replace("/*ITEMS*/[]", json.dumps(items, ensure_ascii=False))
    out = DATA / "label.html"
    out.write_text(page)
    print(f"{len(items)} listings -> {out}")


if __name__ == "__main__":
    main()
