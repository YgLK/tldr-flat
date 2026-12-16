"""Turn a trained LoRA student into a WebLLM model: merge the adapter, then quantize to q4f16_1 laid out like
the prebuilt WebLLM model of the same base (mlc_quantize.py).

Usage (needs torch, transformers, peft, safetensors, huggingface_hub; no MLC install):
  python research/train/export_webllm.py qwen3-1.7b-deepseek
-> research/data/export/<run>-q4f16_1-MLC/  (params shards + tensor-cache.json + mlc-chat-config.json + tokenizer)

The prebuilt model supplies the tensor layout, mlc-chat-config.json and the tokenizer, so the chat template and the
compiled model library (wasm) are exactly the ones WebLLM already ships: only the weights change.
"""
from __future__ import annotations

import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import mlc_quantize  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[1]
RUNS = ROOT / "data" / "runs"
EXPORT = ROOT / "data" / "export"

# preset (run_config.json) -> (Hugging Face base model, prebuilt WebLLM repo with the same base)
STUDENTS = {
    "qwen3-1.7b": ("Qwen/Qwen3-1.7B", "mlc-ai/Qwen3-1.7B-q4f16_1-MLC"),
    "lfm2.5-1.2b": ("LiquidAI/LFM2.5-1.2B-Instruct", "mlc-ai/LFM2.5-1.2B-Instruct-q4f16_1-MLC"),
}


def merge(run: str, base_id: str, out: pathlib.Path) -> None:
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    if (out / "config.json").exists():
        print(f"merged weights already in {out}")
        return
    base = AutoModelForCausalLM.from_pretrained(base_id, dtype=torch.float16)
    merged = PeftModel.from_pretrained(base, str(RUNS / run / "adapter")).merge_and_unload()
    merged.save_pretrained(str(out), safe_serialization=True)
    AutoTokenizer.from_pretrained(base_id).save_pretrained(str(out))
    print(f"merged -> {out}")


def main() -> None:
    import json

    run = sys.argv[1]
    config = RUNS / run / "run_config.json"
    preset = json.loads(config.read_text())["preset"] if config.exists() else run
    base_id, prebuilt = STUDENTS[preset]
    merged = EXPORT / f"{run}-merged"
    merge(run, base_id, merged)
    sys.argv = [sys.argv[0], str(merged), prebuilt, str(EXPORT / f"{run}-q4f16_1-MLC")]
    mlc_quantize.main()


if __name__ == "__main__":
    main()
