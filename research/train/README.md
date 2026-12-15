# Student model training (LoRA on Google Colab)

Fine-tunes small browser-ready models (0.35–1.7B) on the teacher-labeled OLX listings and scores them on the 145 non-ambiguous human-labeled test listings (`research/data/testset_labels.json`).

## Format

- **Input (`user` message):** identical to `src/prompt.ts` (`TITLE`, `PRICE`, `FIELD czynsz (dodatkowo)`, `DESCRIPTION`), with `null` and integer formatting matching JS.
- **System prompt:** ~30 tokens instead of the 550-token + 2-shot untuned prompt, cutting WebGPU prefill time.
- **Output (`assistant` JSON):**
  ```json
  {"rent":2100,"admin_status":"stated","admin":450,"extras":[50],"metered":true,"deposit":2100}
  ```
  `extras` stays a list of ints so the student never adds numbers and every amount can still be checked against the listing text.

## 1. Build the dataset locally

Run this after teacher labeling finishes (or right now on the completed batches for a smoke test):

```sh
python3 -I research/train/build_dataset.py
# Once an Opus agreement sample exists (research/data/train/opus_*.json):
python3 -I research/train/build_dataset.py --agree-teacher opus
# Optional: redact phone numbers and emails before uploading to Drive/Colab:
python3 -I research/train/build_dataset.py --scrub-pii
```

Outputs go to `research/data/sft/` (gitignored):
- `train.jsonl` (95%, stratified by city & `admin_status`)
- `val.jsonl` (5%)
- `test.jsonl` (145 human-labeled listings; verified 0 ID / description overlap with train & val)
- `manifest.json` (counts and dropped rows)

Zip it for fast upload to Google Drive or Colab:

```sh
zip -j research/data/sft.zip research/data/sft/train.jsonl research/data/sft/val.jsonl research/data/sft/test.jsonl
```

Check the no-AI floor locally:

```sh
python3 -I research/train/eval_student.py --baseline
```

## 2. Run on Google Colab (`colab_train.ipynb`)

1. Open [colab_train.ipynb](colab_train.ipynb) in Google Colab (Upload notebook, or open from GitHub once pushed).
2. Set **Runtime → Change runtime type → GPU**:
   - **L4 (24 GB)** or **A100** (recommended): runs full **bf16 LoRA** automatically (~25–45 min per model on 5,000 rows).
   - **Free T4 (16 GB)**: auto-switches to **4-bit QLoRA** (`--qlora --batch-size 2 --grad-accum 8`), then reloads the 1.7B base in fp16 to merge cleanly.
3. Put `train.jsonl`, `val.jsonl`, `test.jsonl` in Google Drive at `MyDrive/rent-reveal/sft/` — or leave it empty and Cell 3 will prompt you to upload `sft.zip`.
4. (Only needed for gated `speakleash/Bielik-1.5B-v3.0-Instruct`): accept the model licence on Hugging Face and add `HF_TOKEN` in Colab **Secrets** (key icon in the left sidebar).
5. Run Cells 1–7. Everything persists to `MyDrive/rent-reveal/runs/<model>/`:
   - `checkpoints/` — auto-resumed via `--resume` if Colab disconnects
   - `adapter/` — LoRA weights + tokenizer
   - `merged/` — merged weights ready for MLC/WebLLM quantization (`q4f16_1`)
   - `test_report.json` & `test_preds.jsonl` — exact total, whole-badge, per-field, and grounding scores on the 145 test listings

Cell 7 prints a side-by-side comparison table across the naive baseline and all trained candidates.

## 3. Compile the winner for WebLLM (later)

Once one candidate clearly wins on `test_report.json`, download its `merged/` folder from Google Drive, quantize with `mlc_llm` (`q4f16_1`), and benchmark it in `research/browser-bench/run.mjs`.
