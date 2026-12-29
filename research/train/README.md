# Student model training (LoRA)

Fine-tunes small browser-ready models (0.35–1.7B) on teacher-labeled OLX listings and scores them on the 145 non-ambiguous human-reviewed test listings (`research/data/testset_labels.json`).

## Format

- **Input (`user` message):** identical to `userMessage` in `src/student.ts` (`TITLE`, `PRICE`, `FIELD czynsz (dodatkowo)`, `DESCRIPTION`), with `null` and integer formatting matching JS.
- **System prompt:** ~30 tokens instead of the 550-token + 2-shot untuned prompt, so WebGPU reads it faster.
- **Output (`assistant` JSON):**
  ```json
  {"rent":2100,"admin_status":"stated","admin":450,"extras":[50],"metered":true,"deposit":2100}
  ```
  `extras` stays a list of ints so the student never adds numbers and every amount can still be checked against the listing text.

## 1. Build the dataset

Run this after the teacher has labeled the listings:

```sh
python3 -I research/train/build_dataset.py \
  --teacher deepseek \
  --out-dir research/data/sft_deepseek

# Optional: filter to rows where a second teacher agrees
python3 -I research/train/build_dataset.py --teacher deepseek --agree-teacher <prefix>

# Optional: redact phone numbers and emails from listing text
python3 -I research/train/build_dataset.py --teacher deepseek --scrub-pii
```

Outputs are written to the target directory (gitignored):
- `train.jsonl` (95%, stratified by city & `admin_status`)
- `val.jsonl` (5%)
- `test.jsonl` (145 human-reviewed listings; verified 0 ID / description overlap with train & val)
- `manifest.json` (counts and dropped rows)

Score the no-AI baselines (price + czynsz field, and the regex rules) locally:

```sh
python3 -I research/regex_baseline.py test
```

## 2. Fine-tune with LoRA

Install training dependencies on a CUDA machine:

```sh
pip install -r research/train/requirements.txt
```

Run LoRA fine-tuning (assistant-only completion loss, 3 epochs, effective batch 16):

```sh
# Full bf16 LoRA on a 24 GB GPU (e.g. L4, A100, RTX 3090/4090; ~25–45 min per model on 5k rows)
python3 research/train/train_lora.py \
  --model lfm2.5-1.2b \
  --data-dir research/data/sft_deepseek \
  --output-dir research/data/runs/lfm2.5-1.2b-deepseek

python3 research/train/train_lora.py \
  --model qwen3-1.7b \
  --data-dir research/data/sft_deepseek \
  --output-dir research/data/runs/qwen3-1.7b-deepseek
```

Useful flags:
- `--qlora --batch-size 2 --grad-accum 8`: 4-bit NF4 base weights for 16 GB GPUs (reloads in fp16 before merging)
- `--resume`: resume from the latest checkpoint in `<output-dir>/checkpoints/`
- `--dry-run`: inspect resolved config and dataset stats without a GPU
- Presets: `lfm2.5-1.2b`, `lfm2.5-350m`, `qwen3-1.7b`, `qwen3-0.6b`, `bielik-1.5b` (or any Hugging Face model ID; gated models require `HF_TOKEN`)

Each run writes to `research/data/runs/<run>/`:
- `checkpoints/`: intermediate checkpoints (resumable)
- `adapter/`: best LoRA weights + tokenizer
- `merged/`: merged weights (skipped with `--no-merge`)
- `run_config.json`: base model ID and training hyperparameters
- `test_report.json` & `test_preds.jsonl`: exact total, whole-badge, per-field, and grounding scores on the 145 test listings

## 3. Export & evaluate in the browser (WebLLM)

1. Merge the adapter from `research/data/runs/<run>/adapter/` and quantize to `q4f16_1` in WebLLM's layout (no MLC install needed):

   ```sh
   uv run --python 3.12 --with torch --with transformers --with peft --with safetensors --with huggingface_hub \
     python research/train/export_webllm.py qwen3-1.7b-deepseek   # base read from run_config.json
   ```

   `mlc_quantize.py` writes the weights in the layout of WebLLM's prebuilt model for that base architecture. `--check N` compares `N` prebuilt shards byte for byte (run on the untrained base). [Decision 13](../../docs/decisions.md#13-own-4-bit-converter-reuse-webllms-compiled-libraries) explains why it does not use MLC's converter.

2. Benchmark in Chrome on WebGPU over the 145 test listings and score the predictions:

   ```sh
   node research/browser-bench/student.mjs qwen3-1.7b-deepseek-q4f16_1-MLC   # LIMIT=3 for a quick check
   python3 -I research/train/eval_student.py \
     --from-predictions research/data/runs/qwen3-1.7b-deepseek-q4f16_1-MLC-webllm/test_preds.jsonl
   ```
