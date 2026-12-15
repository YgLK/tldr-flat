"""Evaluate a student model (or baseline / predictions file) on research/data/sft/test.jsonl.

Usage:
  # Naive baseline (price + czynsz_field, no GPU needed):
  python3 -I research/train/eval_student.py --baseline

  # Score pre-generated predictions JSONL (each line: {"id": "...", "content": "{...}"}):
  python3 -I research/train/eval_student.py --from-predictions preds.jsonl

  # Run greedy inference with a HF base model or merged checkpoint (on GPU):
  python3 research/train/eval_student.py --model Qwen/Qwen3-1.7B --save-preds out/qwen3-base.jsonl

  # Run greedy inference with a base model + LoRA adapter:
  python3 research/train/eval_student.py --model Qwen/Qwen3-1.7B --adapter out/qwen3-1.7b-lora/adapter --save-preds out/qwen3-lora.jsonl
"""
from __future__ import annotations

import argparse
import collections
import json
import pathlib
import re
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from build_dataset import OUT_DIR, amount_found, badge_tuple, target_total

_THINK_RE = re.compile(r"<think>[\s\S]*?</think>", re.IGNORECASE)
_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def parse_student_json(raw: str) -> dict | None:
    """Extract and validate the student JSON object from raw model output."""
    txt = _THINK_RE.sub("", raw or "").strip()
    txt = _FENCE_RE.sub("", txt).strip()
    # Fallback: pull first {...} block if extra prose wraps the JSON.
    if not txt.startswith("{"):
        start = txt.find("{")
        end = txt.rfind("}")
        if start != -1 and end > start:
            txt = txt[start : end + 1]
    try:
        obj = json.loads(txt)
    except Exception:
        return None
    if not isinstance(obj, dict):
        return None

    rent = obj.get("rent")
    status = obj.get("admin_status")
    admin = obj.get("admin", 0)
    extras = obj.get("extras", [])
    metered = obj.get("metered")
    deposit = obj.get("deposit")

    if not isinstance(rent, (int, float)) or isinstance(rent, bool):
        return None
    if status not in ("stated", "none", "unknown"):
        return None
    if not isinstance(admin, (int, float)) or isinstance(admin, bool):
        return None
    if isinstance(extras, (int, float)) and not isinstance(extras, bool):
        extras_list = [round(extras)] if extras > 0 else []
    elif isinstance(extras, list) and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in extras):
        extras_list = [round(x) for x in extras if x > 0]
    else:
        return None
    if not isinstance(metered, bool):
        return None
    if deposit is not None and (not isinstance(deposit, (int, float)) or isinstance(deposit, bool)):
        return None

    return {
        "rent": round(rent),
        "admin_status": status,
        "admin": round(admin) if status == "stated" else 0,
        "extras": extras_list,
        "metered": metered,
        "deposit": round(deposit) if deposit is not None else None,
    }


def load_test_rows(path: pathlib.Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").split("\n") if line]


def score_predictions(test_rows: list[dict], preds_by_id: dict[str, str]) -> dict:
    """Compute exact total, whole-badge, per-field, and grounding accuracy."""
    c = collections.Counter()
    mismatches: list[dict] = []

    for row in test_rows:
        rid = row["id"]
        want = row["meta"]["target"]
        want_total = target_total(want)
        want_badge = badge_tuple(want)
        raw = preds_by_id.get(rid, "")
        pred = parse_student_json(raw)
        c["n"] += 1

        if pred is None:
            c["invalid_json"] += 1
            mismatches.append({"id": rid, "city": row["city"], "reason": "invalid_json", "want": want_badge, "raw": raw[:140]})
            continue

        c["valid_json"] += 1
        pred_total = target_total(pred)
        pred_badge = badge_tuple(pred)

        # Grounding check against user message text (which contains title + description).
        user_text = row["messages"][1]["content"]
        vals = [pred["rent"]] + ([pred["admin"]] if pred["admin_status"] == "stated" else []) + pred["extras"]
        grounded = all(
            amount_found(v, user_text, row["meta"]["price"], row["meta"]["czynsz_field"], pred["rent"])
            for v in vals
        )
        c["grounded"] += int(grounded)

        c["total_ok"] += int(pred_total == want_total)
        c["badge_ok"] += int(pred_badge == want_badge)
        c["rent_ok"] += int(pred["rent"] == want["rent"])
        c["admin_status_ok"] += int(pred["admin_status"] == want["admin_status"])
        c["admin_ok"] += int(pred["admin"] == want["admin"])
        c["extras_ok"] += int(sum(pred["extras"]) == sum(want["extras"]))
        c["metered_ok"] += int(pred["metered"] == want["metered"])
        c["deposit_ok"] += int(pred["deposit"] == want["deposit"])

        if pred_badge != want_badge:
            mismatches.append({
                "id": rid,
                "city": row["city"],
                "got": pred_badge,
                "want": want_badge,
                "pred": pred,
                "expected": want,
            })

    n = max(c["n"], 1)
    pct = lambda k: round(100.0 * c[k] / n, 1)
    return {
        "n": c["n"],
        "valid_json": c["valid_json"],
        "valid_json_pct": pct("valid_json"),
        "grounded_pct": pct("grounded"),
        "total_ok": c["total_ok"],
        "total_pct": pct("total_ok"),
        "badge_ok": c["badge_ok"],
        "badge_pct": pct("badge_ok"),
        "fields": {
            "rent_pct": pct("rent_ok"),
            "admin_status_pct": pct("admin_status_ok"),
            "admin_pct": pct("admin_ok"),
            "extras_sum_pct": pct("extras_ok"),
            "metered_pct": pct("metered_ok"),
            "deposit_pct": pct("deposit_ok"),
        },
        "mismatches": mismatches,
    }


def make_naive_baseline(test_rows: list[dict]) -> dict[str, str]:
    """Price + usable czynsz_field (> 1 zł), no AI."""
    preds: dict[str, str] = {}
    for row in test_rows:
        price = round(row["meta"]["price"])
        field = row["meta"]["czynsz_field"]
        stated = field is not None and field > 1
        obj = {
            "rent": price,
            "admin_status": "stated" if stated else "unknown",
            "admin": round(field) if stated else 0,
            "extras": [],
            "metered": False,
            "deposit": None,
        }
        preds[row["id"]] = json.dumps(obj, separators=(",", ":"))
    return preds


def format_inference_prompt(tokenizer, messages: list[dict]) -> str:
    """Apply the model's chat template, disabling Qwen3 thinking mode when supported."""
    kwargs = {"tokenize": False, "add_generation_prompt": True}
    try:
        return tokenizer.apply_chat_template(messages, enable_thinking=False, **kwargs)
    except TypeError:
        return tokenizer.apply_chat_template(messages, **kwargs)


def run_hf_inference(
    test_rows: list[dict],
    model_name: str,
    adapter_path: str | None = None,
    max_new_tokens: int = 96,
    batch_size: int = 8,
    load_in_4bit: bool = False,
) -> tuple[dict[str, str], dict]:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    dtype = torch.bfloat16 if (torch.cuda.is_available() and torch.cuda.is_bf16_supported()) else torch.float16
    tok_src = adapter_path if (adapter_path and (pathlib.Path(adapter_path) / "tokenizer_config.json").exists()) else model_name
    tokenizer = AutoTokenizer.from_pretrained(tok_src)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "left"

    model_kwargs: dict = {"device_map": "auto", "dtype": dtype}
    if load_in_4bit:
        from transformers import BitsAndBytesConfig
        model_kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_compute_dtype=dtype, bnb_4bit_quant_type="nf4"
        )

    model = AutoModelForCausalLM.from_pretrained(model_name, **model_kwargs)
    if adapter_path:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, adapter_path)
    model.eval()

    prompts = [format_inference_prompt(tokenizer, row["messages"][:2]) for row in test_rows]
    preds: dict[str, str] = {}
    t0 = time.perf_counter()

    for i in range(0, len(test_rows), batch_size):
        batch_rows = test_rows[i : i + batch_size]
        batch_prompts = prompts[i : i + batch_size]
        enc = tokenizer(batch_prompts, return_tensors="pt", padding=True, truncation=True, max_length=3072).to(model.device)
        in_len = enc["input_ids"].shape[1]
        with torch.inference_mode():
            out = model.generate(
                **enc,
                max_new_tokens=max_new_tokens,
                do_sample=False,
                pad_token_id=tokenizer.pad_token_id,
                eos_token_id=tokenizer.eos_token_id,
            )
        gen = tokenizer.batch_decode(out[:, in_len:], skip_special_tokens=True)
        for row, text in zip(batch_rows, gen):
            preds[row["id"]] = text.strip()

    elapsed = time.perf_counter() - t0
    return preds, {"seconds": round(elapsed, 2), "ms_per_listing": round(1000 * elapsed / max(len(test_rows), 1), 1)}


def print_report(label: str, report: dict, show_misses: int = 15) -> None:
    f = report["fields"]
    print(f"\n=== {label} (n={report['n']}) ===")
    print(
        f"  Total exact: {report['total_ok']}/{report['n']} ({report['total_pct']}%)\n"
        f"  Whole badge: {report['badge_ok']}/{report['n']} ({report['badge_pct']}%)\n"
        f"  Valid JSON:  {report['valid_json']}/{report['n']} ({report['valid_json_pct']}%) | Grounded: {report['grounded_pct']}%\n"
        f"  Fields:      rent {f['rent_pct']}% | admin_status {f['admin_status_pct']}% | admin {f['admin_pct']}% | "
        f"extras {f['extras_sum_pct']}% | metered {f['metered_pct']}% | deposit {f['deposit_pct']}%"
    )
    if show_misses and report["mismatches"]:
        print(f"  First {min(show_misses, len(report['mismatches']))} badge mismatches:")
        for m in report["mismatches"][:show_misses]:
            if m.get("reason") == "invalid_json":
                print(f"    [{m['city']} {m['id']}] INVALID JSON want={m['want']} raw={m['raw']!r}")
            else:
                print(f"    [{m['city']} {m['id']}] got={m['got']} want={m['want']}")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--test", type=pathlib.Path, default=OUT_DIR / "test.jsonl", help="Path to test.jsonl")
    p.add_argument("--baseline", action="store_true", help="Evaluate naive price + czynsz_field baseline")
    p.add_argument("--from-predictions", type=pathlib.Path, help="Score an existing predictions JSONL file")
    p.add_argument("--model", help="Hugging Face model id or local checkpoint directory")
    p.add_argument("--adapter", help="Optional PEFT LoRA adapter directory")
    p.add_argument("--batch-size", type=int, default=8)
    p.add_argument("--max-new-tokens", type=int, default=96)
    p.add_argument("--load-in-4bit", action="store_true")
    p.add_argument("--save-preds", type=pathlib.Path, help="Write per-listing predictions JSONL here")
    p.add_argument("--save-report", type=pathlib.Path, help="Write full JSON score report here")
    p.add_argument("--show-misses", type=int, default=15)
    args = p.parse_args()

    test_rows = load_test_rows(args.test)
    timing = None

    if args.baseline:
        label = "naive price + czynsz_field"
        preds = make_naive_baseline(test_rows)
    elif args.from_predictions:
        label = str(args.from_predictions)
        preds = {
            str(x["id"]): x["content"]
            for line in args.from_predictions.read_text(encoding="utf-8").split("\n")
            if line
            for x in [json.loads(line)]
        }
    elif args.model:
        label = f"{args.model}" + (f" + {args.adapter}" if args.adapter else "")
        preds, timing = run_hf_inference(
            test_rows,
            args.model,
            adapter_path=args.adapter,
            max_new_tokens=args.max_new_tokens,
            batch_size=args.batch_size,
            load_in_4bit=args.load_in_4bit,
        )
    else:
        p.error("Pass one of --baseline, --from-predictions, or --model")

    if args.save_preds:
        args.save_preds.parent.mkdir(parents=True, exist_ok=True)
        with args.save_preds.open("w", encoding="utf-8") as f:
            for row in test_rows:
                f.write(json.dumps({"id": row["id"], "content": preds.get(row["id"], "")}, ensure_ascii=False) + "\n")

    report = score_predictions(test_rows, preds)
    if timing:
        report["timing"] = timing
    print_report(label, report, show_misses=args.show_misses)
    if timing:
        print(f"  Timing: {timing['seconds']}s total ({timing['ms_per_listing']} ms/listing)")

    if args.save_report:
        args.save_report.parent.mkdir(parents=True, exist_ok=True)
        args.save_report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
