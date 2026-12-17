"""LoRA fine-tuning for TLDR Flat's small browser student models (TRL + PEFT).

Designed to run on a single Google Cloud GPU (L4 24GB, A100, or T4 with --qlora).
Trains on assistant-only completion loss over research/data/sft_deepseek/{train,val}.jsonl,
optionally merges the adapter for MLC/WebLLM compilation, and evaluates on test.jsonl.

Usage:
  # Run one of the three student presets:
  python3 research/train/train_lora.py --model bielik-1.5b
  python3 research/train/train_lora.py --model qwen3-1.7b
  python3 research/train/train_lora.py --model lfm2.5-1.2b

  # Inspect prompt/completion formatting and dataset stats without a GPU:
  python3 research/train/train_lora.py --model qwen3-1.7b --dry-run
"""
from __future__ import annotations

import argparse
import inspect
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from build_dataset import OUT_DIR

MODEL_PRESETS: dict[str, str] = {
    "bielik-1.5b": "speakleash/Bielik-1.5B-v3.0-Instruct",
    "qwen3-1.7b": "Qwen/Qwen3-1.7B",
    "qwen3-0.6b": "Qwen/Qwen3-0.6B",
    "lfm2.5-1.2b": "LiquidAI/LFM2.5-1.2B-Instruct",
    "lfm2.5-350m": "LiquidAI/LFM2.5-350M",
}


def resolve_model_id(name: str) -> str:
    return MODEL_PRESETS.get(name, name)


def slugify_model(name: str) -> str:
    return name.split("/")[-1].lower().replace(" ", "-")


def apply_chat_template_no_think(tokenizer, messages: list[dict], *, add_generation_prompt: bool) -> str:
    """Apply chat template with Qwen3 thinking disabled when the template accepts it."""
    kwargs = {"tokenize": False, "add_generation_prompt": add_generation_prompt}
    try:
        return tokenizer.apply_chat_template(messages, enable_thinking=False, **kwargs)
    except TypeError:
        return tokenizer.apply_chat_template(messages, **kwargs)


def row_to_prompt_completion(tokenizer, row: dict) -> dict[str, str]:
    """Build exact (prompt, completion) strings so TRL masks loss to assistant tokens only."""
    messages = row["messages"]
    prompt = apply_chat_template_no_think(tokenizer, messages[:2], add_generation_prompt=True)
    full = apply_chat_template_no_think(tokenizer, messages, add_generation_prompt=False)
    if full.startswith(prompt):
        completion = full[len(prompt) :]
    else:
        # Fallback for templates that alter whitespace/prefix between prompt and full render.
        eos = tokenizer.eos_token or ""
        completion = messages[2]["content"] + eos
    return {"prompt": prompt, "completion": completion}


def load_jsonl(path: pathlib.Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").split("\n") if line]


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument(
        "--model",
        required=True,
        help=f"Preset ({', '.join(MODEL_PRESETS)}) or any Hugging Face model id",
    )
    p.add_argument("--data-dir", type=pathlib.Path, default=OUT_DIR, help="Directory with train.jsonl, val.jsonl, test.jsonl")
    p.add_argument("--output-dir", type=pathlib.Path, default=None, help="Output directory (default: research/data/runs/<model>)")
    p.add_argument("--epochs", type=float, default=3.0)
    p.add_argument("--lr", type=float, default=2e-4)
    p.add_argument("--batch-size", type=int, default=4, help="Per-device train batch size")
    p.add_argument("--grad-accum", type=int, default=4, help="Gradient accumulation steps (effective batch = batch-size * grad-accum)")
    p.add_argument("--max-length", type=int, default=2560, help="Max sequence length in tokens (~99%% of listings fit in 2048-2560)")
    p.add_argument("--lora-r", type=int, default=16)
    p.add_argument("--lora-alpha", type=int, default=32)
    p.add_argument("--lora-dropout", type=float, default=0.05)
    p.add_argument("--seed", type=int, default=20261215)
    p.add_argument("--qlora", action="store_true", help="Load base model in 4-bit NF4 (only needed on <=16GB GPUs like T4)")
    p.add_argument("--no-merge", action="store_true", help="Skip saving merged full weights after training")
    p.add_argument("--skip-eval", action="store_true", help="Skip running eval_student.py on test.jsonl after training")
    p.add_argument("--resume", action="store_true", help="Resume from the latest checkpoint in output-dir/checkpoints if one exists")
    p.add_argument("--dry-run", action="store_true", help="Print resolved config and dataset counts without loading torch/GPU")
    args = p.parse_args()

    model_id = resolve_model_id(args.model)
    out_dir = args.output_dir or (args.data_dir.parent / "runs" / slugify_model(args.model))
    train_path = args.data_dir / "train.jsonl"
    val_path = args.data_dir / "val.jsonl"
    test_path = args.data_dir / "test.jsonl"

    train_raw = load_jsonl(train_path)
    val_raw = load_jsonl(val_path)
    test_raw = load_jsonl(test_path) if test_path.exists() else []

    if args.dry_run:
        print(
            f"Dry run OK\n"
            f"  model:      {model_id}\n"
            f"  output_dir: {out_dir}\n"
            f"  train/val/test: {len(train_raw)} / {len(val_raw)} / {len(test_raw)}\n"
            f"  epochs={args.epochs}, lr={args.lr}, eff_batch={args.batch_size * args.grad_accum}, "
            f"max_length={args.max_length}, lora_r={args.lora_r}, qlora={args.qlora}\n"
            f"  sample assistant target: {train_raw[0]['messages'][2]['content']}"
        )
        return

    import torch
    from datasets import Dataset
    from peft import LoraConfig
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from trl import SFTConfig, SFTTrainer

    use_bf16 = torch.cuda.is_available() and torch.cuda.is_bf16_supported()
    dtype = torch.bfloat16 if use_bf16 else torch.float16

    print(f"Loading tokenizer & model: {model_id} (dtype={dtype}, qlora={args.qlora})")
    tokenizer = AutoTokenizer.from_pretrained(model_id)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"

    train_ds = Dataset.from_list([row_to_prompt_completion(tokenizer, r) for r in train_raw])
    val_ds = Dataset.from_list([row_to_prompt_completion(tokenizer, r) for r in val_raw])

    # Quick sanity check on token lengths before spending GPU time.
    sample_lens = [
        len(tokenizer(ex["prompt"] + ex["completion"], add_special_tokens=False)["input_ids"])
        for ex in train_ds.select(range(min(200, len(train_ds))))
    ]
    over = sum(1 for n in sample_lens if n > args.max_length)
    print(
        f"Dataset ready: {len(train_ds)} train, {len(val_ds)} val | "
        f"sample tok len median={sorted(sample_lens)[len(sample_lens)//2]}, "
        f"max={max(sample_lens)}, over max_length={over}/{len(sample_lens)}"
    )
    print(f"Sample completion tail: {train_ds[0]['completion']!r}")

    model_kwargs: dict = {"device_map": "auto", "dtype": dtype}
    if args.qlora:
        from transformers import BitsAndBytesConfig
        model_kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=dtype,
        )

    model = AutoModelForCausalLM.from_pretrained(model_id, **model_kwargs)
    model.config.use_cache = False

    peft_config = LoraConfig(
        r=args.lora_r,
        lora_alpha=args.lora_alpha,
        lora_dropout=args.lora_dropout,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules="all-linear",
    )

    steps_per_epoch = max(1, len(train_ds) // (args.batch_size * args.grad_accum))
    eval_steps = max(25, steps_per_epoch // 2)

    # Handle minor TRL SFTConfig kwarg differences across versions (max_length vs max_seq_length).
    sft_params = inspect.signature(SFTConfig.__init__).parameters
    sft_kwargs: dict = {
        "output_dir": str(out_dir / "checkpoints"),
        "num_train_epochs": args.epochs,
        "per_device_train_batch_size": args.batch_size,
        "per_device_eval_batch_size": args.batch_size,
        "gradient_accumulation_steps": args.grad_accum,
        "learning_rate": args.lr,
        "lr_scheduler_type": "cosine",
        "weight_decay": 0.01,
        "bf16": use_bf16,
        "fp16": not use_bf16,
        "gradient_checkpointing": True,
        "gradient_checkpointing_kwargs": {"use_reentrant": False},
        "logging_steps": 10,
        "eval_strategy": "steps",
        "eval_steps": eval_steps,
        "save_strategy": "steps",
        "save_steps": eval_steps,
        "save_total_limit": 2,
        "load_best_model_at_end": True,
        "metric_for_best_model": "eval_loss",
        "greater_is_better": False,
        "seed": args.seed,
        "report_to": "none",
    }
    if "warmup_ratio" in sft_params:
        sft_kwargs["warmup_ratio"] = 0.05
    elif "warmup_steps" in sft_params:
        sft_kwargs["warmup_steps"] = max(1, int(0.05 * steps_per_epoch * args.epochs))
    if "max_length" in sft_params:
        sft_kwargs["max_length"] = args.max_length
    elif "max_seq_length" in sft_params:
        sft_kwargs["max_seq_length"] = args.max_length
    if "completion_only_loss" in sft_params:
        sft_kwargs["completion_only_loss"] = True

    training_args = SFTConfig(**sft_kwargs)

    trainer_kwargs: dict = {
        "model": model,
        "args": training_args,
        "train_dataset": train_ds,
        "eval_dataset": val_ds,
        "peft_config": peft_config,
    }
    trainer_params = inspect.signature(SFTTrainer.__init__).parameters
    if "processing_class" in trainer_params:
        trainer_kwargs["processing_class"] = tokenizer
    else:
        trainer_kwargs["tokenizer"] = tokenizer

    trainer = SFTTrainer(**trainer_kwargs)
    ckpt_dir = out_dir / "checkpoints"
    resume_from: str | bool = False
    if args.resume and ckpt_dir.exists() and any(ckpt_dir.glob("checkpoint-*")):
        resume_from = True
        print(f"Resuming from latest checkpoint in {ckpt_dir}")
    trainer.train(resume_from_checkpoint=resume_from)

    adapter_dir = out_dir / "adapter"
    adapter_dir.mkdir(parents=True, exist_ok=True)
    trainer.save_model(str(adapter_dir))
    tokenizer.save_pretrained(str(adapter_dir))
    print(f"Saved LoRA adapter to {adapter_dir}")

    # Save run config for reproducibility.
    (out_dir / "run_config.json").write_text(
        json.dumps(
            {
                "model_id": model_id,
                "preset": args.model,
                "train_rows": len(train_ds),
                "val_rows": len(val_ds),
                "epochs": args.epochs,
                "lr": args.lr,
                "effective_batch_size": args.batch_size * args.grad_accum,
                "max_length": args.max_length,
                "lora_r": args.lora_r,
                "lora_alpha": args.lora_alpha,
                "qlora": args.qlora,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    # Free training memory before merge / eval.
    del trainer, model
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    eval_target_model = model_id
    eval_adapter: str | None = str(adapter_dir)

    if not args.no_merge:
        from peft import PeftModel

        merged_dir = out_dir / "merged"
        print(f"Merging LoRA adapter into bf16 base weights -> {merged_dir}")
        base = AutoModelForCausalLM.from_pretrained(model_id, device_map="auto", dtype=dtype)
        merged = PeftModel.from_pretrained(base, str(adapter_dir)).merge_and_unload()
        merged.save_pretrained(str(merged_dir), safe_serialization=True)
        tokenizer.save_pretrained(str(merged_dir))
        del merged, base
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        eval_target_model = str(merged_dir)
        eval_adapter = None

    if not args.skip_eval and test_path.exists():
        from eval_student import print_report, run_hf_inference, score_predictions

        print(f"Evaluating on {test_path} ({len(test_raw)} listings)...")
        preds, timing = run_hf_inference(test_raw, eval_target_model, adapter_path=eval_adapter)
        report = score_predictions(test_raw, preds)
        report["timing"] = timing
        print_report(f"{args.model} (LoRA)", report)
        (out_dir / "test_report.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        with (out_dir / "test_preds.jsonl").open("w", encoding="utf-8") as f:
            for r in test_raw:
                f.write(json.dumps({"id": r["id"], "content": preds.get(r["id"], "")}, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
