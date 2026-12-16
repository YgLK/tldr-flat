#!/bin/sh
# Untrained short, untrained long, trained: same 145 listings, same machine, latency on 30 of them.
# Usage: research/train/eval_local.sh [hf-model-id] [run-name]   (default: Qwen/Qwen3-1.7B qwen3-1.7b)
# Needs the adapter in research/data/runs/<run-name>/adapter (download it from Colab).
set -e
cd "$(dirname "$0")/.."
M=${1:-Qwen/Qwen3-1.7B}
N=${2:-qwen3-1.7b}
R="uv run --quiet --python 3.12 --with torch --with transformers --with accelerate --with peft python train/eval_student.py --batch-size 4 --max-new-tokens 128 --timing 30 --show-misses 0"
$R --model $M --prompt short --save-report data/runs/$N-untrained-short/test_report.json --save-preds data/runs/$N-untrained-short/test_preds.jsonl
$R --model $M --prompt long  --save-report data/runs/$N-untrained-long/test_report.json  --save-preds data/runs/$N-untrained-long/test_preds.jsonl
$R --model $M --adapter data/runs/$N/adapter --prompt short --save-report data/runs/$N-trained-local/test_report.json --save-preds data/runs/$N-trained-local/test_preds.jsonl
