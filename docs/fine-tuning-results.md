# Fine-tuning a small model to read rental costs

TLDR Flat asks a language model to read an OLX listing and return the monthly costs. The proof of concept sent each listing to Claude Haiku through OpenRouter; the extension now runs a small fine-tuned model in the browser instead, with no API key and nothing leaving the machine. This document records how that model was made: how the data was labeled, which teacher labeled the training set, how the students were trained, and what training bought.

The labeling rules are in [extraction-spec.md](extraction-spec.md); the decisions and their reasons, in order, are in [decisions.md](decisions.md). Every number below was measured on the same 145 listings.

## Summary

| | Whole badge right | Total right | Per listing | 40-listing page | Download | Runs |
|---|---|---|---|---|---|---|
| No AI (price + czynsz field) | 22.8% | 64.8% | – | – | – | – |
| Best untrained small model (Qwen3 1.7B, long prompt) | 35.2% | 59.3% | 1.4 s | – | – | Mac (PyTorch) |
| **Qwen3 1.7B + LoRA, 4-bit** | **89.7%** | **92.4%** | **1.07 s** | **43 s** | **939 MB** | **Chrome (WebGPU)** |
| **LFM2.5 1.2B + LoRA, 4-bit** | **86.9%** | **91.7%** | **0.62 s** | **25 s** | **633 MB** | **Chrome (WebGPU)** |
| DeepSeek V4.1 Flash (teacher of the shipped students, API) | 96.6% | 98.6% | – | – | – | API |
| Claude Sonnet 5.5 (first teacher, API) | 98% | 99% | – | – | – | API |

- **Whole badge** is what the card shows: the total, whether it is a lower bound (`od`, formerly `+?`) and `⚡` all right.
- The browser figures are medians on an M4 Pro, one listing at a time.
- Without training, a small model is worse than adding price + czynsz field. With LoRA on 4 717 teacher-labeled listings, both students reach about 90% and run in the browser in under a second and a half per listing.
- **The shipped students learned from DeepSeek's labels.** The first ones learned from Claude Sonnet's, but Anthropic's terms do not allow training models on Claude's output. Retrained on labels from DeepSeek V4.1 Flash (MIT licence), they score within one listing of the Sonnet-trained ones: [Retraining on DeepSeek's labels](#retraining-on-deepseeks-labels).
- Almost every amount comes from the listing text: 98.6% for Qwen, 100% for LFM. LFM always returns valid JSON; Qwen did on 144 of 145, and the one exception (`"metered":0` instead of `false`) still gives the right badge in the extension.

**LFM2.5 1.2B ships as the default; Qwen3 1.7B stays selectable.** Why, and the other decisions along the way: [decisions.md](decisions.md).

| | Qwen3 1.7B | LFM2.5 1.2B |
|---|---|---|
| Whole badge | 89.7% (+3 points, 4 listings, within noise) | 86.9% |
| Speed | 1.07 s per listing | **0.62 s** (1.7× faster) |
| Download | 939 MB | **633 MB** |
| Licence | **Apache 2.0**, no limits | LFM Open License v1.0: Apache-style, but commercial use only for organisations under $10M annual revenue. A fine-tuned model must keep this licence. |

## Test set

- 148 listings, 37 each from Warszawa, Wrocław, Gdańsk and Poznań, drawn with a fixed seed (`research/testset_ids.json`).
- Labeled by hand, one listing at a time, on a local labeling page (`research/make_label_page.py`). Each label has the rent, the admin fee and its status (stated, none or unknown), fixed extras, whether usage-based costs come on top (⚡), and the deposit.
- Every rule settled while labeling went into the spec and the prompts in the same commit. About 30 rules came out of this, such as the czynsz field at or above the price, advances (zaliczki) versus usage estimates, the price + field split, and multi-unit listings.
- 3 listings are marked ambiguous and excluded from scoring, which leaves **145**.
- After labeling, a blind Sonnet run (one that never saw the labels or drafts) was compared with the labels. 6 listings differed, and 2 of those were labeling errors that were then fixed.

## Metrics

- **Total**: the fixed monthly total (rent + admin fee if stated + extras) matches the label exactly.
- **Whole badge**: what the card shows is right: the total, the `od` lower-bound marker (admin fee status; formerly `+?`) and the `⚡`. This is the main metric.
- **Valid JSON**: the answer parses and has the right shape.
- **Grounded**: every amount in the answer appears in the listing text, or equals the price or the czynsz field.

## Teacher comparison

Each candidate labeled all 148 listings blind from the spec. Scored on 145:

| Teacher | Total | Whole badge |
|---|---|---|
| Claude Opus 5.5 | 99% | 99% |
| Claude Sonnet 5.5 | 99% | 98% |
| Gemini 4 Neon | 98% | 97% |
| DeepSeek V4.1 Flash (older prompt) | 83% | 72% |
| DeepSeek V4.1 Flash (full spec, scored later) | 98.6% | 96.6% |

Opus, Sonnet and Gemini are within noise of each other. **Sonnet** labeled the training set because it costs less than Opus at the same accuracy. DeepSeek, given the whole spec, was scored later and replaced Sonnet for the shipped students: [Retraining on DeepSeek's labels](#retraining-on-deepseeks-labels). On the 6 listings where the human label overrode the draft, a fresh Sonnet run matched 5, which suggests its score is not just agreement with its own drafts.

Where all three big models went wrong, the spec was the problem, and two rules were added: a rent typo is checked against the text's own total, and a utility estimate is never the admin fee.

## Training data

This section and the ones after it, up to [Retraining on DeepSeek's labels](#retraining-on-deepseeks-labels), describe the first training run, on Sonnet's labels. The retraining used the same listings, settings and tools.

- 7 054 listings collected from 7 cities (adds Kraków, Łódź and Katowice). The test set, the 52 earlier Kraków listings, and reposted copies of any of them are removed by text hash, so no test listing leaks into training.
- 5 000 sampled with a fixed seed, in 100 batches of 50, labeled by Sonnet from the spec (`research/make_train_batches.py`, `research/data/train/TASK.md`).
- `research/check_train_labels.py` requires every amount to appear in the listing and every quote to be verbatim. 4 listings failed and 39 were marked ambiguous; all of these were dropped.
- Final split: **4 712 train, 245 validation, 145 test**.
- The student learns a compact answer, `{"rent","admin_status","admin","extras":[...],"metered","deposit"}`, from a one-sentence prompt. The rules live in the weights, not in the prompt.

## Training

LoRA in bf16 on a Colab L4 (`research/train/train_lora.py`, `colab_train.ipynb`). Both students use the same settings:

| Setting | Value |
|---|---|
| LoRA rank / alpha | 16 / 32, all linear layers |
| Epochs | 3 (882 steps) |
| Learning rate | 2e-4, cosine, 5% warmup |
| Effective batch | 16 |
| Max length | 2 560 tokens |
| Loss | cross-entropy on the answer tokens only |
| Checkpoint | lowest validation loss |

QLoRA was not needed: both models fit in bf16 on 24 GB.

![Train and validation loss](img/loss_curves.png)

- Most of the loss is gone after about 0.2 epochs, which is the model learning the answer format.
- Validation loss flattens after epoch 2 to 2.5. The best checkpoints are Qwen at epoch 2.5 (0.0078) and LFM at epoch 3 (0.0153).
- Training loss drops at each epoch boundary while validation loss stays flat: mild overfitting in the third epoch. The best-checkpoint rule keeps it from hurting the result, but early stopping would have saved about 15–20% of the training time.

## Results

All rows are on the 145 test listings and the same MacBook (M4 Pro, PyTorch on the Apple GPU). Latency is measured at batch size 1 on 30 listings; the medians are shown. The long prompt is the labeling rules plus two worked examples (`--prompt long` in `research/train/eval_student.py`).

| Model | Variant | Total | Whole badge | Valid JSON | Grounded | Prompt | TTFT | Per listing |
|---|---|---|---|---|---|---|---|---|
| No AI | price + czynsz field | 64.8% | 22.8% | 100% | 100% | – | – | – |
| Qwen3 1.7B | untrained, short prompt | 49.0% | 3.4% | 99.3% | 97.9% | 540 tok | 293 ms | 942 ms |
| | untrained, long prompt | 59.3% | 35.2% | 98.6% | 93.8% | 1 379 tok | 730 ms | 1 408 ms |
| | **LoRA** | **95.2%** | **90.3%** | 100% | 99.3% | 540 tok | 346 ms | 1 090 ms |
| LFM2.5 1.2B | untrained, short prompt | 0.0% | 0.0% | 77.2% | 47.6% | 539 tok | 199 ms | 742 ms |
| | untrained, long prompt | 34.5% | 2.1% | 89.7% | 69.7% | 1 385 tok | 474 ms | 914 ms |
| | **LoRA** | **91.0%** | **87.6%** | 100% | 99.3% | 539 tok | 235 ms | **634 ms** |
| Sonnet 5.5 | teacher | 99% | 98% | | | | | |

Per field after LoRA:

| Field | Qwen3 1.7B | LFM2.5 1.2B |
|---|---|---|
| Rent | 97.9% | 97.9% |
| Admin status | 98.6% | 98.6% |
| Admin fee | 97.9% | 93.8% |
| Extras | 97.9% | 97.2% |
| ⚡ | 95.2% | 96.6% |
| Deposit | 99.3% | 97.9% |

### What training bought

- **Neither untrained model beats price + field**, even with every rule in the prompt. Without training, a small model is not worth running here.
- **Qwen:** the whole badge rises from 35% with the best prompt to 90% after LoRA. LoRA is also 23% faster per listing, because the prompt is 2.5× shorter (TTFT 730 → 346 ms).
- **LFM:** untrained, it produces nonsense: the listing's id as the admin fee, `"admin_status": "znany"`. After LoRA it gets 87.6% of badges right.
- Both students always return valid JSON. In 99.3% of listings every amount comes from the text.

### Where the students are wrong

- **Qwen (15 listings):**
  - 7 are ⚡ calls in both directions. These are the same borderline wordings that were argued over while labeling.
  - 3 are cases the big teachers also got wrong: a rent typo, a utility estimate for two people, and the price + field split.
  - The rest are real misses: a missed advance (132 zł), a missed 49 zł extra, the lower seasonal fee taken instead of the higher one, a wrong unit's rent, and one misread amount (2 000 instead of 200). That last one is the only ungrounded amount.
- **LFM (8 listings that Qwen gets right):**
  - rounding: 1 210 for 1 210,52, and 338 for 337;
  - the lower seasonal fee (470 instead of 650, 270 instead of 450);
  - a missed second extra.
- 9 badge errors are shared by both students: the hard cases.

The extension can catch an ungrounded amount without a model: an amount that does not appear in the listing is left out and the badge shows the total as a lower bound (`od …`, formerly `+?`).

### Caveats

- 145 listings is a small test. At 90%, the uncertainty is about ±5 points.
- The latency was measured with PyTorch on the Mac. It is good for comparing variants with each other, but it is not what users see. On the Mac, LFM runs a slow reference version of its convolution layers (`causal_conv1d`), so its numbers understate it. In an earlier WebLLM benchmark, LFM2.5 1.2B read prompts about 1.8× faster than Qwen3 1.7B.
- The Mac computes in fp16 and the L4 in bf16. Qwen's local result matches Colab exactly; LFM's differs by one listing (87.6% vs 88.3% in Colab).

## In the browser

Both students were merged, quantized to 4 bits (q4f16_1) and run with WebLLM in Chrome on WebGPU (M4 Pro), on the same 145 listings and with the same one-sentence prompt. This is the setup the extension would ship.

| Student (LoRA, 4-bit) | Total | Whole badge | Valid JSON | Grounded | Per listing (median / p95 / p99) | Prompt reading | Writing | Download |
|---|---|---|---|---|---|---|---|---|
| Qwen3 1.7B | 91.7% | **90.3%** | 100% | 99.3% | 1 067 / 1 957 / 2 597 ms | 1 296 tok/s | 65 tok/s | 939 MB |
| LFM2.5 1.2B | 91.7% | 87.6% | 100% | **100%** | **631 / 1 024 / 1 299 ms** | 2 081 tok/s | 108 tok/s | **633 MB** |

- **4 bits cost almost nothing:**
  - Qwen keeps its 90.3% whole badge, and its total drops from 95.2% to 91.7%.
  - LFM matches its bf16 result exactly (87.6% on the Mac, 88.3% on Colab).
- **LFM is 1.7× faster and 1/3 smaller.** A page of 40 listings takes about 25 s with LFM and 43 s with Qwen, one listing at a time.
- **The accuracy gap is 4 listings of 145**, within the test's uncertainty. The speed gap is not.

### In the extension

The same 145 listings on one OLX search page served from a file, through the built extension as it ships: offscreen page, 256-token prompt chunks, grounding guard (see [decisions.md](decisions.md)). The background sends every listing at once and the model answers one at a time, so the gap between two answers is one listing's inference time.

| Student | p50 | p90 | p95 | p99 | Max | First badge | All 145 | Total | Whole badge |
|---|---|---|---|---|---|---|---|---|---|
| **LFM2.5 1.2B** | **634 ms** | **877 ms** | **1 040 ms** | **1 325 ms** | **1 336 ms** | **2.2 s** | **97 s** | 91.7% | 88.3% |
| Qwen3 1.7B | 1 085 ms | 1 570 ms | 1 953 ms | 2 558 ms | 2 933 ms | 3.8 s | 168 s | 91.7% | **90.3%** |

- First badge is from opening the page, with the model loaded from the extension's own files in a fresh profile.
- The times match the bench above within 2% at every percentile (20 ms up to p95, at most 39 ms at p99 and the max): the smaller prompt chunks cost nothing. Repeated runs move each figure by a few tens of milliseconds.
- p99 is about 2.1× the median for LFM and 2.4× for Qwen. The slow tail is the longest listings, not the model stalling: see [inference-speed.md](inference-speed.md).
- A real page has about 40 listings: about 26 s with LFM and 45 s with Qwen until the last badge.
- Accuracy is the bench's: Qwen gives the same answers, and LFM differs on one listing (which it now gets right), a rounding effect of the smaller chunks.
- The first run of this test found a startup race: listings that arrived while the offscreen page was still loading got an error badge (6 to 73 of them per page, depending on timing). Fixed by having every listing wait on the same page creation; 0 errors in every run since.

### Converting without MLC

The released `mlc_llm convert_weight` was not usable here:
- its macOS and Linux nightlies crash while compiling the quantize kernel (mismatched package versions);
- the stable release fails on a missing symbol;
- it has no LFM2 support.

`research/train/mlc_quantize.py` writes q4f16_1 itself:
- groups of 32 weights, scale = max|w| / 7, 4-bit values packed eight to a uint32;
- the tensor layout (names, shards, offsets), `mlc-chat-config.json` and the tokenizer are copied from the prebuilt WebLLM model of the same base, so the browser runs the model library WebLLM already ships.

On the untrained base models, it reproduces the prebuilt files **byte for byte**: 4 Qwen shards and 6 LFM shards checked, covering every tensor type. The two prebuilt files were made by different MLC builds whose float16 arithmetic differs in the last bit:
- Qwen: scale × float16(1/7), round half up;
- LFM: scale ÷ 7, round half to even.

The script supports both.

### One pitfall

The bench first sent Qwen3's `enable_thinking: false` switch to every model. For LFM it put an empty `<think></think>` block in front of the answer, which LFM never saw in training. 12 of 145 answers then came out as `key:value` lines instead of JSON (80.0% whole badge). Sending the switch only to Qwen fixed it. Each student must get exactly the chat format it was trained on.

## Retraining on DeepSeek's labels

Anthropic's Usage Policy forbids using Claude's output to train an AI model without permission ("model distillation"). The students above learned from Sonnet's labels, so their weights cannot be published or shipped. The fix was a teacher whose licence allows it, then the same pipeline again.

**Teacher.** DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash-1214` on OpenRouter, MIT licence) labeled the 145 test listings blind, with the whole spec as its system prompt (`research/teacher_candidates.py`): 98.6% totals, 96.6% whole badges, 100% deposits, for $0.05. That met the bar, so the other permissively licensed candidates were not run. Requests went only to third-party hosts, not to the model maker's own API.

**Labels.** The same 5 000 listings in the same 100 batches (`research/label_train.py`): $1.55 on OpenRouter, no failed requests.

| | Sonnet | DeepSeek |
|---|---|---|
| Dropped: an amount not in the text, a quote not verbatim, or a stated admin fee of 0 | 4 | 24 |
| Dropped: marked ambiguous by the teacher | 39 | 13 |
| Train / validation | 4 712 / 245 | 4 717 / 246 |

The two teachers give the same whole badge on 95.4% of the training listings. The test set is the same file, byte for byte.

**Training.** Same settings as [Training](#training), on a Colab L4 (`research/train/colab_train_deepseek.ipynb`, 885 steps).

![Train and validation loss, DeepSeek labels](img/loss_curves_deepseek.png)

- The best checkpoints are Qwen at epoch 3 (0.0121) and LFM at epoch 2 (0.0189). LFM's validation loss creeps up in epoch 3; the best-checkpoint rule keeps epoch 2.
- The losses are higher than with Sonnet's labels (0.0078 and 0.0153), but they are measured on different validation labels, so they do not compare directly. Slightly less consistent labels would explain it.

**Results.** The same 145 listings at every stage. The extension rows were measured one after the other on the same machine with the same harness.

| Student | Labels | bf16 (Colab): total / badge | 4-bit bench: total / badge | Extension: total / badge | Extension p50 / p95 / p99 |
|---|---|---|---|---|---|
| Qwen3 1.7B | Sonnet | 95.2% / 90.3% | 91.7% / 90.3% | 91.7% / 90.3% | 1 077 / 1 931 / 2 555 ms |
| | **DeepSeek** | 94.5% / **91.7%** | **92.4%** / 89.7% | **93.1% / 91.0%** | 1 056 / 1 981 / 2 535 ms |
| LFM2.5 1.2B | Sonnet | 91.0% / 88.3% | 91.7% / **87.6%** | 91.7% / **88.3%** | 624 / 1 045 / 1 288 ms |
| | **DeepSeek** | **92.4%** / 86.9% | 91.7% / 86.9% | 91.7% / 87.6% | 631 / 1 043 / 1 279 ms |

- **A tie.** Every pair is within 1.4 points, 2 listings, against an uncertainty of about ±5 points. A teacher 1.5 points worse on whole badges did not make a measurably worse student.
- **Mostly the same listings are wrong.** LFM: 13 badge errors are shared; the DeepSeek-trained student fixes 5 and makes 6 new ones, 3 of them `⚡` where the label has none. Qwen: 10 shared, 4 fixed, 5 new.
- **Qwen's bench and extension differ by one listing** because of the invalid answer: Qwen wrote `"metered":0`. The scorer rejects it; the extension reads anything but `true` as no `⚡`, and the badge is right.
- **Speed is unchanged**: same architecture, same prompt length. 0 error badges in the extension.

The extension now ships the DeepSeek-trained weights (`research/data/export/<id>-deepseek-q4f16_1-MLC`) under the cache revision `lora-2-deepseek`, so answers cached from the Sonnet-trained weights are not reused.

## Next

1. ~~Pick the student~~ LFM2.5 1.2B is the default: in the user's own Chrome it was clearly faster and made the page lag less. Qwen stays selectable. The trade-offs were:
   - **LFM2.5 1.2B** if speed and download size matter most;
   - **Qwen3 1.7B** for the extra 3 points and the Apache 2.0 licence.
   - LFM's licence ([LFM Open License v1.0](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/blob/main/LICENSE)) allows use, fine-tuning and redistribution, and commercial use only below $10M annual revenue (§5). A published fine-tune must ship the licence, mark the changed files and keep the notices (§4). The repository could then be "code under MIT, model under the LFM Open License", but not fully open source in the OSI sense. Not legal advice.
2. ~~Wire the student into the extension~~ Done: both students ship and the options page picks one (LFM by default). An amount not found in the listing is left out of the total and shown as `+?`. On 12 test listings in the extension, Qwen got 9 totals right and LFM 10; the whole page took 12 s and 8 s from a cold start, model load included.
3. Measure on a slower machine than the M4 Pro.
4. Publish the DeepSeek-trained students (merged weights, 4-bit WebLLM build, adapters, model cards) on Hugging Face. The listing data stays private: it contains landlords' names and phone numbers.

The model shares the GPU with Chrome's drawing of every tab, so pages stutter while it reads a prompt. The extension holds the next listing until the user has stopped scrolling or typing for 0.4 s, and reads prompts in 256-token chunks instead of 1 024 (no measurable cost: 12 listings in 8.1 s vs 8.0 s). With 8 s of scrolling during extraction, the longest frame was 17 ms with the pause and 50 ms without (headless Chrome, which does not show the stutter seen in a normal window).

## Reproduce

```sh
python3 -I research/make_train_batches.py 50 5000      # batches for the teacher
python3 -I research/check_train_labels.py sonnet         # check teacher labels
python3 -I research/train/build_dataset.py               # SFT train/val/test JSONL
# train on Colab: research/train/colab_train.ipynb
research/train/eval_local.sh Qwen/Qwen3-1.7B qwen3-1.7b  # untrained short/long + trained, with latency
python research/train/export_webllm.py qwen3-1.7b        # merge + 4-bit for WebLLM
node research/browser-bench/student.mjs qwen3-1.7b-q4f16_1-MLC   # 145 listings in Chrome
uv run --with matplotlib python research/train/plot_loss.py

# the shipped students, on DeepSeek's labels (OpenRouter key in a file)
python3 -I research/teacher_candidates.py <key-file> deepseek/deepseek-v4.1-flash-1214   # score the teacher on the test set
python3 -I research/label_train.py <key-file>                                             # label the 5 000 listings
python3 -I research/check_train_labels.py deepseek
python3 -I research/train/build_dataset.py --teacher deepseek --out-dir research/data/sft_deepseek
# train on Colab: research/train/colab_train_deepseek.ipynb
python research/train/export_webllm.py lfm2.5-1.2b-deepseek                     # the build ships export/<id>-deepseek-q4f16_1-MLC
node research/browser-bench/student.mjs lfm2.5-1.2b-deepseek-q4f16_1-MLC
uv run --with matplotlib python research/train/plot_loss.py deepseek
```

The listing data is not in the repository: it contains landlords' names and phone numbers.
