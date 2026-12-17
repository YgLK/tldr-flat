"""Build SFT train/val/test JSONL datasets from teacher labels and human test labels.

Usage:
  python3 -I research/train/build_dataset.py [options]

Reads:
  - research/data/train/in_*.json + <teacher>_*.json   -> train.jsonl, val.jsonl
  - research/data/testset_labels.json + listings/*.jsonl -> test.jsonl

Every row is in standard chat-messages format so TRL SFTTrainer applies each
base model's own chat template (Qwen3, Bielik, LFM2.5):
  {"id": ..., "city": ..., "messages": [{"role": "system", ...}, {"role": "user", ...}, {"role": "assistant", ...}], "meta": {...}}

Input formatting matches src/prompt.ts byte-for-byte (JS null / integer formatting).
Target JSON keeps every amount unsummed so the small student never does arithmetic
and every number remains verifiable against the listing text:
  {"rent":2100,"admin_status":"stated","admin":450,"extras":[50],"metered":true,"deposit":2100}
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import html
import json
import pathlib
import random
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TRAIN_DIR = DATA / "train"
LISTINGS_DIR = DATA / "listings"
OUT_DIR = DATA / "sft_deepseek"

STUDENT_SYSTEM = (
    "Extract monthly rental costs and deposit from a Polish OLX flat listing. "
    'Return ONLY JSON: {"rent":int,"admin_status":"stated"|"none"|"unknown",'
    '"admin":int,"extras":[int,...],"metered":bool,"deposit":int|null}.'
)

STUDENT_SCHEMA = {
    "type": "object",
    "properties": {
        "rent": {"type": "integer"},
        "admin_status": {"type": "string", "enum": ["stated", "none", "unknown"]},
        "admin": {"type": "integer"},
        "extras": {"type": "array", "items": {"type": "integer"}},
        "metered": {"type": "boolean"},
        "deposit": {"type": ["integer", "null"]},
    },
    "required": ["rent", "admin_status", "admin", "extras", "metered", "deposit"],
    "additionalProperties": False,
}

# Conservative PII patterns for optional scrubbing when uploading data to cloud/HF.
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(
    r"(?<!\d)(?:\+?48[\s.-]?)?(?:[5-8]\d{2}|[1-49]\d{2})[\s.-]\d{3}[\s.-]\d{3}(?!\d)"
    r"|(?<!\d)\+?48[\s.-]?\d{9}(?!\d)"
    r"|(?<!\d)(?:[5-8]\d{8})(?!\d)"
)


def clean_html(raw: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(raw or ""))).strip()


def text_key(description: str) -> str:
    """Normalized description fingerprint (mirrors research/make_train_batches.py)."""
    t = re.sub(r"[^a-ząćęłńóśźż0-9]+", "", description.lower())
    return hashlib.sha1(t.encode()).hexdigest()


def digits_only(s: str) -> str:
    return re.sub(r"[\s\u202f\u00a0.,]", "", s)


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def js_num(val: float | int | None) -> str:
    """Format a number or None the exact way JavaScript template literals do."""
    if val is None:
        return "null"
    if isinstance(val, bool):
        return "true" if val else "false"
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val)


def usable_rent_field(field: float | int | None, price: float | int) -> float | int | None:
    """Mirrors usableRentField in src/olx-state.ts."""
    if field is None:
        return None
    return None if field >= price else field


def redact_pii(text: str) -> str:
    text = _EMAIL_RE.sub("[EMAIL]", text)
    text = _PHONE_RE.sub("[TEL]", text)
    return text


def format_user_message(listing: dict, *, scrub_pii: bool = False) -> str:
    """Matches userMessage() in src/prompt.ts byte-for-byte."""
    title = listing["title"]
    desc = listing["description"]
    if scrub_pii:
        title = redact_pii(title)
        desc = redact_pii(desc)
    price = listing["price"]
    field = usable_rent_field(listing.get("czynsz_field"), price)
    return (
        f"TITLE: {title}\n"
        f"PRICE: {js_num(price)} zł\n"
        f"FIELD czynsz (dodatkowo): {js_num(field)}\n"
        f"DESCRIPTION:\n{desc}"
    )


def amount_found(v: int, text: str, price: float, field: float | None, rent: int) -> bool:
    """Mirrors research/check_train_labels.py grounding check."""
    if v in (round(price), round(field if field is not None else -1)):
        return True
    flat = digits_only(text)
    return any(str(c) in flat for c in (v, v - 1)) or (rent > 0 and v % rent == 0)


def validate_teacher_label(listing: dict, label: dict, *, check_quotes: bool = True) -> list[str]:
    """Return list of validation errors; empty list means the label passes."""
    errors: list[str] = []
    status = label.get("admin_status")
    if status not in ("stated", "none", "unknown"):
        errors.append(f"bad admin_status: {status!r}")

    rent = label.get("rent")
    if not isinstance(rent, int) or isinstance(rent, bool) or rent <= 0:
        errors.append(f"bad rent: {rent!r}")

    admin = label.get("admin", 0)
    if status == "stated":
        if not isinstance(admin, int) or isinstance(admin, bool) or admin <= 0:
            errors.append(f"bad stated admin: {admin!r}")
    else:
        if not isinstance(admin, int) or isinstance(admin, bool):
            errors.append(f"bad non-stated admin: {admin!r}")

    extras_raw = label.get("extras")
    if not isinstance(extras_raw, list):
        errors.append(f"bad extras: {extras_raw!r}")
        extras_vals: list[int] = []
    else:
        extras_vals = []
        for e in extras_raw:
            v = e["pln"] if isinstance(e, dict) else e
            if not isinstance(v, int) or isinstance(v, bool) or v <= 0:
                errors.append(f"bad extra pln: {e!r}")
            else:
                extras_vals.append(v)

    if not isinstance(label.get("metered"), bool):
        errors.append(f"bad metered: {label.get('metered')!r}")

    dep = label.get("deposit")
    if dep is not None and (not isinstance(dep, int) or isinstance(dep, bool) or dep < 0):
        errors.append(f"bad deposit: {dep!r}")

    if errors:
        return errors

    text = listing["title"] + " " + listing["description"]
    vals = [rent] + ([admin] if status == "stated" else []) + extras_vals
    for v in vals:
        if not amount_found(v, text, listing["price"], listing.get("czynsz_field"), rent):
            errors.append(f"{v} not in text")

    if check_quotes:
        for q in label.get("quotes", []):
            if norm_ws(q) not in norm_ws(text):
                errors.append(f"quote not verbatim: {q[:60]!r}")

    return errors


def normalize_target(label: dict) -> dict:
    """Convert rich teacher/human label into the compact student JSON object."""
    status = label["admin_status"]
    admin = int(label["admin"]) if status == "stated" else 0
    extras = [
        int(e["pln"] if isinstance(e, dict) else e)
        for e in label.get("extras", [])
    ]
    dep = label.get("deposit")
    return {
        "rent": int(label["rent"]),
        "admin_status": status,
        "admin": admin,
        "extras": extras,
        "metered": bool(label["metered"]),
        "deposit": int(dep) if dep is not None else None,
    }


def target_total(t: dict) -> int:
    return t["rent"] + (t["admin"] if t["admin_status"] == "stated" else 0) + sum(t["extras"])


def badge_tuple(t: dict) -> tuple[int, str, bool]:
    return (target_total(t), t["admin_status"], t["metered"])


def make_sft_row(listing: dict, label: dict, *, scrub_pii: bool = False) -> dict:
    target = normalize_target(label)
    assistant_json = json.dumps(target, ensure_ascii=False, separators=(",", ":"))
    return {
        "id": str(listing["id"]),
        "city": listing["city"],
        "messages": [
            {"role": "system", "content": STUDENT_SYSTEM},
            {"role": "user", "content": format_user_message(listing, scrub_pii=scrub_pii)},
            {"role": "assistant", "content": assistant_json},
        ],
        "meta": {
            "price": listing["price"],
            "czynsz_field": usable_rent_field(listing.get("czynsz_field"), listing["price"]),
            "total": target_total(target),
            "target": target,
        },
    }


def load_raw_listings_by_id(listings_dir: pathlib.Path) -> dict[str, dict]:
    by_id: dict[str, dict] = {}
    for p in sorted(listings_dir.glob("*.jsonl")):
        # Use split("\n"), NOT splitlines(), because descriptions may contain U+2028/U+2029.
        for line in p.read_text(encoding="utf-8").split("\n"):
            if not line:
                continue
            a = json.loads(line)
            aid = str(a["id"])
            if aid in by_id:
                continue
            params = {x["key"]: x["normalizedValue"] for x in a.get("params", [])}
            raw_field = params.get("rent")
            field_val = float(raw_field) if raw_field not in (None, "") else None
            price = a["price"]["regularPrice"]["value"]
            by_id[aid] = {
                "id": aid,
                "city": p.stem,
                "title": a["title"],
                "price": price,
                "czynsz_field": usable_rent_field(field_val, price),
                "description": clean_html(a.get("description", "")),
            }
    return by_id


def load_second_teacher_labels(train_dir: pathlib.Path, teacher: str) -> dict[str, dict]:
    labels: dict[str, dict] = {}
    for p in sorted(train_dir.glob(f"{teacher}_*.json")):
        labels.update(json.loads(p.read_text(encoding="utf-8")))
    return labels


def stratified_split(
    rows: list[dict], val_ratio: float, seed: int
) -> tuple[list[dict], list[dict]]:
    """Stratified split by (city, admin_status) with a fixed seed."""
    rng = random.Random(seed)
    buckets: dict[tuple[str, str], list[dict]] = collections.defaultdict(list)
    for r in rows:
        buckets[(r["city"], r["meta"]["target"]["admin_status"])].append(r)

    train_rows: list[dict] = []
    val_rows: list[dict] = []
    for key in sorted(buckets):
        grp = list(buckets[key])
        rng.shuffle(grp)
        n_val = round(len(grp) * val_ratio)
        if val_ratio > 0 and len(grp) >= 10 and n_val == 0:
            n_val = 1
        val_rows.extend(grp[:n_val])
        train_rows.extend(grp[n_val:])

    rng.shuffle(train_rows)
    rng.shuffle(val_rows)
    return train_rows, val_rows


def write_jsonl(path: pathlib.Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def build_datasets(
    *,
    train_dir: pathlib.Path = TRAIN_DIR,
    listings_dir: pathlib.Path = LISTINGS_DIR,
    testset_labels_path: pathlib.Path = DATA / "testset_labels.json",
    out_dir: pathlib.Path = OUT_DIR,
    teacher: str = "deepseek",
    agree_teacher: str | None = None,
    val_ratio: float = 0.05,
    seed: int = 20261215,
    scrub_pii: bool = False,
    allow_quote_mismatch: bool = False,
) -> dict:
    # 1. Build held-out test set from human labels.
    test_labels = json.loads(testset_labels_path.read_text(encoding="utf-8"))
    raw_by_id = load_raw_listings_by_id(listings_dir)

    test_rows: list[dict] = []
    test_ids: set[str] = set()
    test_text_keys: set[str] = set()
    test_ambiguous = 0

    for aid, label in test_labels.items():
        if aid not in raw_by_id:
            raise ValueError(f"Test listing {aid} not found in {listings_dir}")
        listing = raw_by_id[aid]
        test_ids.add(aid)
        test_text_keys.add(text_key(listing["description"]))
        if label.get("ambiguous"):
            test_ambiguous += 1
            continue
        test_rows.append(make_sft_row(listing, label, scrub_pii=scrub_pii))

    # 2. Load optional second teacher (e.g. Opus 500-listing sample) for agreement filtering.
    agree_labels = load_second_teacher_labels(train_dir, agree_teacher) if agree_teacher else {}

    # 3. Build train + val rows from teacher batches.
    batch_files = sorted(train_dir.glob(f"{teacher}_*.json"))
    stats = collections.Counter()
    dropped_details: list[str] = []
    seen_ids: set[str] = set()
    seen_texts: set[str] = set()
    usable_rows: list[dict] = []

    for out_path in batch_files:
        in_path = train_dir / out_path.name.replace(f"{teacher}_", "in_", 1)
        if not in_path.exists():
            raise FileNotFoundError(f"Missing input batch {in_path} for {out_path}")
        inp = {str(x["id"]): x for x in json.loads(in_path.read_text(encoding="utf-8"))}
        lab = json.loads(out_path.read_text(encoding="utf-8"))
        stats["batches"] += 1

        for aid, listing in inp.items():
            if aid not in lab:
                stats["missing_label"] += 1
                continue
            label = lab[aid]
            stats["seen"] += 1

            tk = text_key(listing["description"])
            if aid in test_ids or tk in test_text_keys:
                stats["dropped_test_leak"] += 1
                dropped_details.append(f"{out_path.name} {aid}: overlaps test set")
                continue
            if aid in seen_ids or tk in seen_texts:
                stats["dropped_duplicate"] += 1
                continue

            if label.get("ambiguous"):
                stats["dropped_ambiguous"] += 1
                continue

            errs = validate_teacher_label(listing, label, check_quotes=not allow_quote_mismatch)
            if errs:
                stats["dropped_validation"] += 1
                dropped_details.append(f"{out_path.name} {aid}: " + "; ".join(errs))
                continue

            if agree_labels and aid in agree_labels:
                other = agree_labels[aid]
                if other.get("ambiguous"):
                    stats["dropped_agree_ambiguous"] += 1
                    continue
                t1 = normalize_target(label)
                t2 = normalize_target(other)
                if badge_tuple(t1) != badge_tuple(t2):
                    stats["dropped_disagreement"] += 1
                    dropped_details.append(
                        f"{out_path.name} {aid}: {teacher}={badge_tuple(t1)} vs {agree_teacher}={badge_tuple(t2)}"
                    )
                    continue
                stats["agree_checked_match"] += 1

            seen_ids.add(aid)
            seen_texts.add(tk)
            usable_rows.append(make_sft_row(listing, label, scrub_pii=scrub_pii))

    train_rows, val_rows = stratified_split(usable_rows, val_ratio=val_ratio, seed=seed)

    # Final leakage assertion.
    train_val_ids = {r["id"] for r in train_rows} | {r["id"] for r in val_rows}
    assert not (train_val_ids & test_ids), "Test ID leaked into train/val!"

    write_jsonl(out_dir / "train.jsonl", train_rows)
    write_jsonl(out_dir / "val.jsonl", val_rows)
    write_jsonl(out_dir / "test.jsonl", test_rows)

    summary = {
        "teacher": teacher,
        "agree_teacher": agree_teacher,
        "scrub_pii": scrub_pii,
        "batches": stats["batches"],
        "seen": stats["seen"],
        "train": len(train_rows),
        "val": len(val_rows),
        "test": len(test_rows),
        "test_ambiguous_excluded": test_ambiguous,
        "dropped": {k: v for k, v in stats.items() if k.startswith("dropped_") or k == "missing_label"},
        "agree_checked_match": stats.get("agree_checked_match", 0),
        "dropped_details": dropped_details,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return summary


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--teacher", default="deepseek", help="Primary teacher prefix (default: deepseek)")
    p.add_argument("--agree-teacher", default=None, help="Optional second teacher prefix to filter disagreements (e.g. opus)")
    p.add_argument("--val-ratio", type=float, default=0.05, help="Validation split ratio (default: 0.05)")
    p.add_argument("--seed", type=int, default=20261215, help="Random seed for stratified split")
    p.add_argument("--out-dir", type=pathlib.Path, default=OUT_DIR, help="Output directory (default: research/data/sft_deepseek)")
    p.add_argument("--scrub-pii", action="store_true", help="Redact phone numbers and emails from text")
    p.add_argument("--allow-quote-mismatch", action="store_true", help="Keep rows whose amounts ground even if a quote isn't verbatim")
    args = p.parse_args()

    summary = build_datasets(
        out_dir=args.out_dir,
        teacher=args.teacher,
        agree_teacher=args.agree_teacher,
        val_ratio=args.val_ratio,
        seed=args.seed,
        scrub_pii=args.scrub_pii,
        allow_quote_mismatch=args.allow_quote_mismatch,
    )
    print(
        f"Built SFT datasets in {args.out_dir}:\n"
        f"  batches: {summary['batches']} ({summary['seen']} teacher rows)\n"
        f"  train:   {summary['train']}\n"
        f"  val:     {summary['val']}\n"
        f"  test:    {summary['test']} (excluded {summary['test_ambiguous_excluded']} ambiguous)\n"
        f"  dropped: {summary['dropped']}"
    )
    for line in summary["dropped_details"][:20]:
        print("  drop:", line)


if __name__ == "__main__":
    main()
