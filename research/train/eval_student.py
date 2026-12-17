"""Evaluate a student model (or baseline / predictions file) on research/data/sft_deepseek/test.jsonl.

Usage:
  # Naive baseline (price + czynsz_field, no GPU needed):
  python3 -I research/train/eval_student.py --baseline

  # Score pre-generated predictions JSONL (each line: {"id": "...", "content": "{...}"}):
  python3 -I research/train/eval_student.py --from-predictions preds.jsonl

  # Run greedy inference with a HF base model or merged checkpoint (on GPU):
  python3 research/train/eval_student.py --model Qwen/Qwen3-1.7B --save-preds out/qwen3-base.jsonl

  # Run greedy inference with a base model + LoRA adapter:
  python3 research/train/eval_student.py --model Qwen/Qwen3-1.7B --adapter out/qwen3-1.7b-lora/adapter --save-preds out/qwen3-lora.jsonl

  # Untrained model with the full rules prompt and two worked examples, plus TTFT/TPOT on 30 listings:
  python3 research/train/eval_student.py --model Qwen/Qwen3-1.7B --prompt long --timing 30

--prompt short (default) is the one-sentence prompt the student is trained with. --prompt long adds the
labeling rules and two examples: what an untrained model needs to have a chance, and what training removes.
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

# The rules of docs/extraction-spec.md in prompt form, for the student's output shape. Mirrors SIMPLE_SYSTEM in
# research/browser-bench/simple.mjs, with extras as a list and the deposit added.
LONG_SYSTEM = """Read a Polish flat rental listing and return ONLY JSON:
{"rent":int,"admin_status":"stated"|"none"|"unknown","admin":int,"extras":[int,...],"metered":bool,"deposit":int|null}
rent = base rent paid to the owner (odstępne, czynsz najmu, cena). If the description states a different rent than PRICE, use the description. If the description gives two different rents (e.g. Polish and English parts disagree), use the one equal to PRICE. If the text's own total adds up only with PRICE, the text rent is a typo: use PRICE.
admin_status = "stated" if an admin fee (czynsz administracyjny, opłaty administracyjne/eksploatacyjne, czynsz + media as one fixed sum) is given, "none" if the text says there is none or it is included (bezczynszowe, w cenie, brak czynszu), else "unknown".
admin = that fee in zł, 0 if none or unknown. A fixed "media"/"opłaty" sum that is the only charge besides rent is the admin fee. Seasonal fee: the higher figure. A FIELD czynsz of 0 or 1 is a placeholder; otherwise use the FIELD when the text gives no fee. A utility estimate ("prąd, gaz, woda około 800 zł przy 2 osobach") is never the admin fee.
extras = list of other fixed monthly payments: ryczałt, zaliczka na media/prąd/C.O., internet, parking that belongs to the flat or is in the price, wywóz śmieci given as its own amount (inside the admin fee it is part of admin). Not optional costs (opcja, możliwość, dostępne, za dodatkową opłatą, parking offered as an add-on), not surcharges for a second person or a pet, not estimates.
metered = true if some costs are paid by usage (wg zużycia, wg liczników, wg faktur, media dodatkowo), a utility is excluded from a fixed sum ("oprócz prądu"), included only up to a cap, or a bare utility amount is given ("prąd: 150 zł", not a zaliczka/ryczałt).
deposit = the kaucja in zł ("dwukrotność czynszu" = 2 x rent), null if not stated, a range ("od 2600"), or "do uzgodnienia".
Rent "z opłatami": if it equals PRICE + FIELD, rent = PRICE and admin = FIELD; otherwise the whole amount is rent, admin_status "none". Fee ranges: the higher figure. Ignore promotions. Several units: the one matching PRICE. Count each cost once. Round to whole złoty. Never add amounts up and never compute a difference."""

LONG_SHOTS = [
    {"role": "user", "content": "TITLE: Kawalerka Podgórze\nPRICE: 2100 zł\nFIELD czynsz (dodatkowo): 1\nDESCRIPTION:\nWynajmę kawalerkę 28 m2. Cena najmu 2100 zł + czynsz administracyjny 450 zł + internet 50 zł. Prąd wg licznika. Kaucja 2100 zł."},
    {"role": "assistant", "content": '{"rent":2100,"admin_status":"stated","admin":450,"extras":[50],"metered":true,"deposit":2100}'},
    {"role": "user", "content": "TITLE: 2 pokoje bezczynszowe Nowa Huta\nPRICE: 2400 zł\nFIELD czynsz (dodatkowo): null\nDESCRIPTION:\nMieszkanie bezczynszowe, opłaty administracyjne są w cenie najmu. Ryczałt za ogrzewanie 200 zł miesięcznie. Media według zużycia ok. 300 zł. Kaucja: dwukrotność czynszu."},
    {"role": "assistant", "content": '{"rent":2400,"admin_status":"none","admin":0,"extras":[200],"metered":true,"deposit":4800}'},
]


def prompt_messages(row: dict, prompt: str) -> list[dict]:
    """The chat the model sees: the training prompt, or the long rules prompt with two worked examples."""
    if prompt == "long":
        return [{"role": "system", "content": LONG_SYSTEM}, *LONG_SHOTS, row["messages"][1]]
    return row["messages"][:2]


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
    batch_size: int = 4,
    load_in_4bit: bool = False,
    prompt: str = "short",
    timing_n: int = 0,
) -> tuple[dict[str, str], dict]:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    dtype = torch.bfloat16 if (torch.cuda.is_available() and torch.cuda.is_bf16_supported()) else torch.float16
    # An adapter folder copied without tokenizer.json has only part of the tokenizer: use the base model's then.
    tok_src = adapter_path if (adapter_path and all((pathlib.Path(adapter_path) / f).exists() for f in ("tokenizer_config.json", "tokenizer.json"))) else model_name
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
    for attr in ("temperature", "top_p", "top_k", "min_p"):
        if hasattr(model.generation_config, attr):
            setattr(model.generation_config, attr, None)

    prompts = [format_inference_prompt(tokenizer, prompt_messages(row, prompt)) for row in test_rows]
    preds: dict[str, str] = {}
    t0 = time.perf_counter()

    for i in range(0, len(test_rows), batch_size):
        batch_rows = test_rows[i : i + batch_size]
        batch_prompts = prompts[i : i + batch_size]
        enc = tokenizer(
            batch_prompts,
            return_tensors="pt",
            padding=True,
            truncation=True,
            max_length=3072,
            add_special_tokens=False,
        ).to(model.device)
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
    timing = {"seconds": round(elapsed, 2), "ms_per_listing": round(1000 * elapsed / max(len(test_rows), 1), 1)}
    if timing_n:
        timing |= measure_latency(model, tokenizer, prompts[:timing_n], max_new_tokens)
    return preds, timing


def measure_latency(model, tokenizer, prompts: list[str], max_new_tokens: int) -> dict:
    """Per-listing latency at batch size 1, the way the extension runs: TTFT is the time to the first token
    (reading the prompt), TPOT the time per output token after it. Measured on the GPU here, so compare runs
    with each other, not with the browser."""
    import statistics
    import torch

    sync = torch.cuda.synchronize if torch.cuda.is_available() else (lambda: None)

    def gen(enc, n):
        sync()
        t = time.perf_counter()
        with torch.inference_mode():
            out = model.generate(**enc, max_new_tokens=n, do_sample=False,
                                 pad_token_id=tokenizer.pad_token_id, eos_token_id=tokenizer.eos_token_id)
        sync()
        return time.perf_counter() - t, out.shape[1] - enc["input_ids"].shape[1]

    enc0 = tokenizer(prompts[0], return_tensors="pt", add_special_tokens=False).to(model.device)
    gen(enc0, 4)  # warm-up: first call pays for kernel setup
    ttft, tpot, in_toks, out_toks = [], [], [], []
    for text in prompts:
        enc = tokenizer(text, return_tensors="pt", add_special_tokens=False).to(model.device)
        first, _ = gen(enc, 1)
        total, n = gen(enc, max_new_tokens)
        ttft.append(first)
        in_toks.append(enc["input_ids"].shape[1])
        out_toks.append(n)
        if n > 1:
            tpot.append((total - first) / (n - 1))
    ms = lambda xs: round(1000 * statistics.median(xs), 1) if xs else None
    return {
        "latency_n": len(prompts),
        "prompt_tokens_median": int(statistics.median(in_toks)),
        "output_tokens_median": int(statistics.median(out_toks)),
        "ttft_ms_median": ms(ttft),
        "tpot_ms_median": ms(tpot),
        "ms_per_listing_bs1_median": round(1000 * statistics.median(ttft) + (statistics.median(out_toks) - 1) * (statistics.median(tpot) if tpot else 0) * 1000, 1),
    }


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
    p.add_argument("--prompt", choices=("short", "long"), default="short",
                   help="short: the one-sentence training prompt; long: labeling rules + two worked examples")
    p.add_argument("--timing", type=int, default=0, metavar="N",
                   help="Also measure TTFT/TPOT at batch size 1 on the first N test listings")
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
        label = f"{args.model}" + (f" + {args.adapter}" if args.adapter else "") + f" [{args.prompt} prompt]"
        preds, timing = run_hf_inference(
            test_rows,
            args.model,
            adapter_path=args.adapter,
            max_new_tokens=args.max_new_tokens,
            batch_size=args.batch_size,
            load_in_4bit=args.load_in_4bit,
            prompt=args.prompt,
            timing_n=args.timing,
        )
    else:
        p.error("Pass one of --baseline, --from-predictions, or --model")

    if args.save_preds:
        args.save_preds.parent.mkdir(parents=True, exist_ok=True)
        with args.save_preds.open("w", encoding="utf-8") as f:
            for row in test_rows:
                f.write(json.dumps({"id": row["id"], "content": preds.get(row["id"], "")}, ensure_ascii=False) + "\n")

    report = score_predictions(test_rows, preds)
    report["prompt"] = args.prompt if args.model else None
    if timing:
        report["timing"] = timing
    print_report(label, report, show_misses=args.show_misses)
    if timing:
        print(f"  Timing: {timing['seconds']}s total ({timing['ms_per_listing']} ms/listing, batched)")
        if "ttft_ms_median" in timing:
            print(f"  Latency (bs=1, n={timing['latency_n']}): prompt {timing['prompt_tokens_median']} tok, "
                  f"TTFT {timing['ttft_ms_median']} ms, TPOT {timing['tpot_ms_median']} ms, "
                  f"~{timing['ms_per_listing_bs1_median']} ms/listing")

    if args.save_report:
        args.save_report.parent.mkdir(parents=True, exist_ok=True)
        args.save_report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
