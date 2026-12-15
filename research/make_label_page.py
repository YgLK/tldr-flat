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


def total(x: dict) -> float:
    return (x.get("rent") or 0) + (x.get("admin") or 0 if x.get("admin_status") == "stated" else 0) + sum(e["pln"] for e in x.get("extras", []))


def second_opinion_flags(draft: dict, sec: dict | None) -> list[str]:
    """Flags where an independent second labeler (Sonnet) disagrees with the draft, so the reviewer looks closer."""
    if not sec:
        return []
    flags = []
    if round(total(draft)) != round(total(sec)) or draft.get("admin_status") != sec.get("admin_status"):
        parts = [f"rent {sec['rent']}", f"admin {sec['admin_status']}" + (f" {sec['admin']}" if sec["admin_status"] == "stated" else "")]
        parts += [f"+{e['pln']} {e['label']}" for e in sec.get("extras", [])]
        flags.append(f"Sonnet disagrees: {round(total(sec))} zł ({', '.join(parts)})")
    if bool(draft.get("metered")) != bool(sec.get("metered")):
        flags.append(f"Usage-based costs: draft says {'yes' if draft.get('metered') else 'no'}, Sonnet says {'yes' if sec.get('metered') else 'no'}")
    if sec.get("ambiguous"):
        flags.append("Sonnet: ambiguous" + (f" ({sec['note']})" if sec.get("note") else ""))
    elif sec.get("note"):
        flags.append(f"Sonnet note: {sec['note']}")
    return flags


WORDS = {"jedn": 1, "jeden": 1, "jednego": 1, "dw": 2, "dwa": 2, "dwóch": 2, "dwukrotn": 2, "trz": 3, "trzy": 3, "trzech": 3, "trzykrotn": 3}


def draft_deposit(desc: str, rent: int) -> int | None:
    """Best-effort pre-fill for the reviewer: an explicit amount near "kaucja", or N x rent ("dwukrotność czynszu")."""
    m = re.search(r"kaucj\w*[^.\d]{0,40}?(\d[\d\s.]{1,8})\s*(?:zł|pln|zl)", desc, re.I) or re.search(
        r"kaucj\w*(?:\s+(?:zwrotna|wynosi|w\s+wysokości|:|-|–))*\s*(\d{1,2}[\s.]?\d{3})\b", desc, re.I)
    if m:
        return int(re.sub(r"\D", "", m.group(1)))
    m = re.search(r"kaucj\w*[^.]{0,60}?\b(jedn|jeden|jednego|dw|dwa|dwóch|dwukrotn|trz|trzy|trzech|trzykrotn)\w*\s*(?:miesi|czynsz|krotn|odstęp)", desc, re.I)
    if m:
        return WORDS[m.group(1).lower()] * rent
    return None


def main() -> None:
    ids = json.loads((ROOT / "testset_ids.json").read_text())
    drafts = json.loads((DATA / "testset_drafts.json").read_text())
    ads = {}
    for p in sorted((DATA / "listings").glob("*.jsonl")):
        for line in p.read_text().split("\n"):
            if line:
                a = json.loads(line)
                ads[str(a["id"])] = (p.stem, a)
    second, deposits = {}, {}
    for f in (DATA / "second_opinion").glob("out_*.json"):
        second.update(json.loads(f.read_text()))
    for f in (DATA / "second_opinion").glob("deposit_*.json"):
        deposits.update(json.loads(f.read_text()))
    v2 = {}
    for f in (DATA / "second_opinion").glob("v2_*.json"):
        v2.update(json.loads(f.read_text()))
    items = []
    for i in ids:
        city, a = ads[i]
        params = {x["key"]: x["normalizedValue"] for x in a["params"]}
        price = a["price"]["regularPrice"]["value"]
        if i in v2:
            # Drafts written against the spec's settled rules replace the first-round drafts and their flags.
            d = v2[i]
            flags = ([f"Rent {d['rent']} differs from listing price {price}"] if d["rent"] != price else []) \
                + ([f"Ambiguous? {d['note']}"] if d.get("ambiguous")
                   # The advance rule changed after these drafts: every stated zaliczka is now a fixed extra.
                   else [f"Advance rule changed, re-check: {d['note']}"] if re.search(r"advance|zaliczk", d.get("note", ""), re.I)
                   else [f"Check: {d['note']}"] if d.get("note") else [])
            items.append({
                "id": i, "city": city, "url": a["url"], "title": a["title"], "price": price, "rentField": params.get("rent"),
                "description": clean(a["description"]),
                "draft": {"rent": d["rent"], "admin_status": d["admin_status"], "admin": d["admin"],
                          "extras": d["extras"], "metered": d["metered"]},
                "flags": flags,
                "draftDeposit": d["deposit"],
            })
            continue
        d = drafts[i]
        items.append({
            "id": i, "city": city, "url": a["url"], "title": a["title"],
            "price": a["price"]["regularPrice"]["value"], "rentField": params.get("rent"),
            "description": clean(a["description"]),
            "draft": {"rent": d.get("rent"), "admin_status": d.get("admin_status", "unknown"), "admin": d.get("admin", 0),
                      "extras": [{"label": e["label"], "pln": e["pln"]} for e in d.get("extras", [])],
                      # Tick only when both labelers say so: the draft model over-ticks this box.
                      "metered": bool(d.get("metered")) and bool((second.get(i) or {"metered": True}).get("metered"))},
            "flags": d.get("flags", []) + second_opinion_flags(d, second.get(i))
            + ([f"Kaucja: {deposits[i]['note']}"] if deposits.get(i, {}).get("note") else []),
            # Sonnet read every listing for its deposit; the regex only fills listings it has not covered.
            "draftDeposit": deposits[i]["deposit"] if i in deposits
            else draft_deposit(clean(a["description"]), a["price"]["regularPrice"]["value"]),
        })
    page = (ROOT / "label_template.html").read_text().replace("/*ITEMS*/[]", json.dumps(items, ensure_ascii=False))
    out = DATA / "label.html"
    out.write_text(page)
    print(f"{len(items)} listings -> {out}")


if __name__ == "__main__":
    main()
