# Fine-tuning a small model to read rental costs

TLDR Flat asks a language model to read an OLX listing and return the monthly costs. The proof of concept sent each listing to Claude Haiku through OpenRouter. A small fine-tuned model that runs in the browser replaced it, so the extension needs no API key and no listing leaves the machine. The extension now uses regex rules by default and downloads the model only when the user asks for it. This document records how that model was made: how the data was labeled, which teacher labeled the training set, how the students were trained, and how much better they are than regex rules.

The labeling rules are in [extraction-spec.md](extraction-spec.md); the decisions and their reasons, in order, are in [decisions.md](decisions.md). Every number below was measured on the same 145 listings.

## Summary

| | Whole badge right | Total right | Per listing | 40-listing page | Download | Runs |
|---|---|---|---|---|---|---|
| OLX's own numbers (price + czynsz field) | 22.8% | 64.8% | – | – | – | – |
| Baseline: regex rules on the description (the extension's default) | 77.9% | 85.5% | 1 ms | – | – | Chrome (JavaScript) |
| Best untrained small model (Qwen3 1.7B, long prompt) | 35.2% | 59.3% | 1.4 s | – | – | Mac (PyTorch) |
| **Qwen3 1.7B + LoRA, 4-bit** | **89.7%** | **92.4%** | **1.07 s** | **43 s** | **980 MB** | **Chrome (WebGPU)** |
| **LFM2.5 1.2B + LoRA, 4-bit** | **86.9%** | **91.7%** | **0.62 s** | **25 s** | **663 MB** | **Chrome (WebGPU)** |
| DeepSeek V4.1 Flash (the teacher, API) | 96.6% | 98.6% | – | – | – | API |

- **Whole badge** is what the card shows: the total, whether it is a lower bound (`od`, formerly `+?`), and whether usage-billed utilities come on top (`metered`) all right.
- The browser figures are medians on an M4 Pro, one listing at a time.
- **The baseline to beat is a set of regex rules**, at 77.9% of badges right. The students add 9 points (LFM) and 12 points (Qwen). See [Regex baseline](#regex-baseline).
- Without training, a small model is far below the rules (35.2%). With LoRA on 4 717 listings labeled by DeepSeek V4.1 Flash ($1.55), both students reach about 90% and run in the browser in under a second and a half per listing.
- Almost every amount comes from the listing text: 98.6% for Qwen, 100% for LFM. LFM always returns valid JSON; Qwen did on 144 of 145, and the one exception (`"metered":0` instead of `false`) still gives the right badge in the extension.

**The regex rules are the default, and either model can be downloaded on the options page.** LFM2.5 1.2B is faster and uses the GPU less. Qwen3 1.7B scored slightly higher. [decisions.md](decisions.md) gives the reasons.

| | Qwen3 1.7B | LFM2.5 1.2B |
|---|---|---|
| Whole badge | 89.7% (+3 points, 4 listings, within noise) | 86.9% |
| Speed | 1.07 s per listing | **0.62 s** (1.7× faster) |
| Download | 980 MB | **663 MB** |
| Licence | **Apache 2.0**, no limits | LFM Open License v1.0: Apache-style, but commercial use only for organisations under $10M annual revenue. A fine-tuned model must keep this licence. |

## Test set

- 148 listings, 37 each from Warszawa, Wrocław, Gdańsk and Poznań, drawn with a fixed seed (`research/testset_ids.json`).
- Labels were drafted by an LLM, then confirmed or corrected by one person, one listing at a time, on a local labeling page (`research/make_label_page.py`). The final label gives the same badge as the draft on 140 of the 145 scored listings, so some draft mistakes may have been accepted. Each label has the rent, the admin fee and its status (stated, none or unknown), fixed extras, whether usage-based costs come on top (`metered`), and the deposit.
- Every rule settled while labeling went into the spec and the prompts in the same commit. About 30 rules came out of this, such as the czynsz field at or above the price, advances (zaliczki) versus usage estimates, the price + field split, and multi-unit listings.
- 3 listings are marked ambiguous and excluded from scoring, which leaves **145**.
- After labeling, a blind run of the LLM that wrote the drafts (it saw neither the labels nor the drafts) was compared with the labels. Using the same LLM makes this a weaker check than an independent one. 6 listings differed, and 2 of those were labeling errors that were then fixed.

## Metrics

- **Total**: the fixed monthly total (rent + admin fee if stated + extras) matches the label exactly.
- **Whole badge**: what the card shows is right: the total, the `od` lower-bound marker (admin fee status; formerly `+?`), and the `metered` flag (usage-billed utilities). This is the main metric.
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
| **DeepSeek V4.1 Flash (whole spec as the prompt)** | **98.6%** | **96.6%** |

- Opus, Sonnet and Gemini are within noise of each other, and DeepSeek with the whole spec is 1–2 points behind them.
- **DeepSeek V4.1 Flash labeled the training set.** Its MIT licence allows training other models on its output, and the whole test set cost $0.05 (`deepseek/deepseek-v4.1-flash-1214` on OpenRouter, `research/teacher_candidates.py`). Requests went only to third-party hosts, not to the model maker's own API. It met the bar, so the other permissively licensed candidates were not run.
- The test labels started from drafts by one of the models compared here, so its score may be flattered.

Where all three big models went wrong, the spec was the problem, and two rules were added: a rent typo is checked against the text's own total, and a utility estimate is never the admin fee.

## Training data

- 7 054 listings collected from 7 cities (adds Kraków, Łódź and Katowice). The test set, the 52 earlier Kraków listings, and reposted copies of any of them are removed by text hash, so no test listing leaks into training.
- 5 000 sampled with a fixed seed, in 100 batches of 50 (`research/make_train_batches.py`), labeled by DeepSeek with the same prompt as above (`research/label_train.py`): $1.55 on OpenRouter, no failed requests.
- `research/check_train_labels.py` and `build_dataset.py` require every amount to appear in the listing, every quote to be verbatim, and a stated admin fee to be more than 0. 24 listings failed and 13 were marked ambiguous by the teacher; all of these were dropped.
- Final split: **4 717 train, 246 validation, 145 test**.
- The student learns a compact answer, `{"rent","admin_status","admin","extras":[...],"metered","deposit"}`, from a one-sentence prompt, with the rules encoded in the weights.

## Training

LoRA in bf16 on a Colab L4 (`research/train/train_lora.py`, `colab_train.ipynb`). Both students use the same settings:

| Setting | Value |
|---|---|
| LoRA rank / alpha | 16 / 32, all linear layers |
| Epochs | 3 (885 steps) |
| Learning rate | 2e-4, cosine, 5% warmup |
| Effective batch | 16 |
| Max length | 2 560 tokens |
| Loss | cross-entropy on the answer tokens only |
| Checkpoint | lowest validation loss |

QLoRA was not needed: both models fit in bf16 on 24 GB.

![Train and validation loss](img/loss_curves.png)

- Most of the loss is gone after about 0.2 epochs, which is the model learning the answer format.
- The best checkpoints are Qwen at epoch 3 (0.0121) and LFM at epoch 2 (0.0189).
- Training loss drops at each epoch boundary. Qwen's validation loss still falls slightly in the third epoch; LFM's creeps up after epoch 2, which is mild overfitting. The best-checkpoint rule keeps it out of the result, but early stopping would have saved LFM a third of its training time.

## Results

All rows are on the 145 test listings and the same MacBook (M4 Pro, PyTorch on the Apple GPU). Latency is measured at batch size 1 on 30 listings; the medians are shown. The long prompt is the labeling rules plus two worked examples (`--prompt long` in `research/train/eval_student.py`).

| Model | Variant | Total | Whole badge | Valid JSON | Grounded | Prompt | TTFT | Per listing |
|---|---|---|---|---|---|---|---|---|
| No AI | OLX's own numbers (price + czynsz field) | 64.8% | 22.8% | 100% | 100% | – | – | – |
| | **regex rules** | **85.5%** | **77.9%** | 100% | 100% | – | – | 1 ms |
| Qwen3 1.7B | untrained, short prompt | 49.0% | 3.4% | 99.3% | 97.9% | 540 tok | 293 ms | 942 ms |
| | untrained, long prompt | 59.3% | 35.2% | 98.6% | 93.8% | 1 379 tok | 730 ms | 1 408 ms |
| | **LoRA** | **94.5%** | **91.7%** | 100% | 100% | 540 tok | 343 ms | 1 078 ms |
| LFM2.5 1.2B | untrained, short prompt | 0.0% | 0.0% | 77.2% | 47.6% | 539 tok | 199 ms | 742 ms |
| | untrained, long prompt | 34.5% | 2.1% | 89.7% | 69.7% | 1 385 tok | 474 ms | 914 ms |
| | **LoRA** | **92.4%** | **86.9%** | 100% | 100% | 539 tok | 234 ms | **625 ms** |
| DeepSeek V4.1 Flash | teacher | 98.6% | 96.6% | | | | | |

The trained rows match the Colab results exactly. Per field after LoRA:

| Field | Qwen3 1.7B | LFM2.5 1.2B |
|---|---|---|
| Rent | 97.2% | 97.9% |
| Admin status | 97.9% | 96.6% |
| Admin fee | 97.2% | 94.5% |
| Extras | 97.2% | 97.2% |
| Metered | 97.9% | 93.8% |
| Deposit | 98.6% | 98.6% |

### What training added

- **Neither untrained model comes close to the regex rules**, even with every labeling rule in the prompt: 35.2% of badges at best, against 77.9%.
- **The trained models beat the rules by 9 points (LFM) and 12 points (Qwen)** in the 4-bit builds the extension uses. They also make fewer large errors ([below](#regex-baseline)).
- **Qwen:** the whole badge rises from 35% with the best prompt to 92% after LoRA. LoRA is also 23% faster per listing, because the prompt is 2.5× shorter (TTFT 730 → 343 ms).
- **LFM:** untrained, it produces nonsense: the listing's id as the admin fee, `"admin_status": "znany"`. After LoRA it gets 86.9% of badges right.
- Both students always return valid JSON, and every amount they report comes from the text.

### Regex baseline

The rules (`src/rules.ts`, scored by `research/regex_baseline.py`) find every amount in the listing, give it the closest label word (czynsz administracyjny, zaliczka, kaucja, miejsce postojowe…) and apply the spec's rules. An LLM wrote the rules and tuned them on the 4 717 training listings only. They were then checked on validation, frozen, and run on the test set. They were first written in Python and later ported to TypeScript for the extension. The two versions give the same answers on all 145 test listings and differ on 11 of the other 4 963.

| Split | Total | Whole badge |
|---|---|---|
| Train (tuned on, teacher labels) | 85.8% | 78.1% |
| Validation (teacher labels) | 81.3% | 76.4% |
| **Test (human-reviewed labels)** | **85.5%** | **77.9%** |

The same 145 listings, compared one by one with the 4-bit students:

| | Only the student is right | Only the regex is right | Exact McNemar p |
|---|---|---|---|
| LFM2.5 1.2B, whole badge | 21 | 8 | 0.024 |
| LFM2.5 1.2B, total | 14 | 5 | 0.064 |
| Qwen3 1.7B, whole badge | 24 | 7 | 0.003 |
| Qwen3 1.7B, total | 15 | 5 | 0.041 |

How far off the monthly total is, on the same listings:

| | Off by more than 100 zł | Too low by more than 100 zł |
|---|---|---|
| OLX's own numbers | 38 | 34 |
| Regex | 18 | 9 |
| LFM2.5 1.2B | 7 | 2 |
| Qwen3 1.7B (one unparsed answer left out) | 5 | 2 |

- **What the model adds is mostly fewer large errors**, above all totals that make a flat look cheaper than it is.
- **What it costs:** a 663 MB download and 0.62 s per listing, against about 1 ms for the regex. That is why the rules are the default and the model is optional.
- **Agreement works as a confidence signal:** where LFM and the regex give the same badge (111 listings), it is right on 105. Where they differ (34), LFM is right on 21. Not used in the extension yet.
- For LFM's total alone, the gap to the regex is within what chance could produce on 145 listings.
- The regex misses seasonal fees ("latem 270 zł, zimą 450 zł"), what an amount includes ("w tym już prąd, internet"), prices per number of people, and several flats in one listing.
- Some misses could be fixed with more rules (seasonal fees, "złotych" spelled out). They were left alone: the rules were frozen before the test run.

### Caveats

- 145 listings is a small test. At 90%, the uncertainty is about ±5 points.
- The same 145 listings were used to pick the teacher, compare the students and study their errors, so the scores may be slightly optimistic. A new test set is needed before claiming a further gain.
- The latency was measured with PyTorch on the Mac. It is good for comparing variants with each other, but it is not what users see. On the Mac, LFM runs a slow reference version of its convolution layers (`causal_conv1d`), so its numbers understate it. In the browser LFM2.5 1.2B reads prompts about 1.6× faster than Qwen3 1.7B (below).

## In the browser

Both students were merged, quantized to 4 bits (q4f16_1) and run with WebLLM in Chrome on WebGPU (M4 Pro), on the same 145 listings and with the same one-sentence prompt. This is the setup the extension uses once a model is downloaded.

| Student (LoRA, 4-bit) | Total | Whole badge | Valid JSON | Grounded | Per listing (median / p95 / p99) | Prompt reading | Writing | Download |
|---|---|---|---|---|---|---|---|---|
| Qwen3 1.7B | **92.4%** | **89.7%** | 99.3% | 98.6% | 1 067 / 1 988 / 2 563 ms | 1 311 tok/s | 65 tok/s | 980 MB |
| LFM2.5 1.2B | 91.7% | 86.9% | **100%** | **100%** | **624 / 1 018 / 1 273 ms** | 2 099 tok/s | 109 tok/s | **663 MB** |

- **4 bits cost at most 3 listings:**
  - Qwen drops from 91.7% to 89.7% whole badges and from 94.5% to 92.4% totals. One of those listings is the `"metered":0` answer, which the scorer rejects and the extension reads correctly.
  - LFM keeps its 86.9% whole badge; its total drops by one listing.
- **LFM is 1.7× faster and 1/3 smaller.** A page of 40 listings takes about 25 s with LFM and 43 s with Qwen, one listing at a time.
- The 4-listing accuracy gap (out of 145) is within the test's uncertainty, whereas the 1.7× speed gap is clear.

### Where the students are wrong

The 4-bit builds the extension uses:

- **Qwen (15 listings):**
  - 4 are `metered` calls in both directions. These are the same borderline wordings that were argued over while labeling.
  - 5 are hard for any reader, and LFM gets them wrong too: a rent typo (1 699 for 1 690), the price + field split, "razem ok. 1600" for a room shared with another tenant, a "900/1000" range, and an all-in "2 700 zł z opłatami".
  - 5 are real misses: the lower seasonal fee (550 instead of 700), the price instead of the "Cena: 3500" in the text, the wrong one of two fees (300 instead of 670), a missed 80 zł internet, and 704 for 703.
  - 1 is the `"metered":0` answer.
- **LFM (19 listings, 10 of them shared with Qwen).** The 9 of its own:
  - 4 are `metered` calls: 3 where the label is `false`, and an electricity estimate counted as a fixed extra instead of `metered`;
  - rounding: 338 for 337, and 1 210 for 1 210,52;
  - the lower seasonal fee (470 instead of 650);
  - 750 instead of 500 for the admin fee;
  - a 400 zł admin fee taken as an extra: the total is right, but the badge says `od`.

The extension can catch an ungrounded amount without a model: an amount that does not appear in the listing is left out and the badge shows the total as a lower bound (`od …`, formerly `+?`).

### In the extension

This test ran the built extension on one OLX search page, served from a file, with the same 145 listings. At the time the weights still shipped inside the extension. It includes the offscreen page, the 256-token prompt chunks and the grounding check (see [decisions.md](decisions.md)). The background sends every listing at once and the model answers one at a time, so the gap between two answers is one listing's inference time.

| Student | p50 | p90 | p95 | p99 | Max | First badge | All 145 | Total | Whole badge |
|---|---|---|---|---|---|---|---|---|---|
| **LFM2.5 1.2B** | **626 ms** | **843 ms** | **1 039 ms** | **1 292 ms** | **1 325 ms** | **2.0 s** | **95 s** | 91.7% | 87.6% |
| Qwen3 1.7B | 1 052 ms | 1 537 ms | 1 982 ms | 2 531 ms | 2 905 ms | 3.1 s | 164 s | **93.1%** | **91.0%** |

- First badge is from opening the page, with the model loaded from the extension's own files in a fresh profile.
- The times match the bench above within about 2% at p50, p95 and p99 (at most 32 ms): the smaller prompt chunks cost nothing. Repeated runs move each figure by a few tens of milliseconds.
- p99 is about 2.1× the median for LFM and 2.4× for Qwen. The slow tail comes from the longest listings: see [inference-speed.md](inference-speed.md).
- A real page has about 40 listings: about 25 s with LFM and 42 s with Qwen until the last badge.
- Accuracy is within 2 listings of the bench. The extension reads anything other than `true` as `metered: false`, so Qwen's `"metered":0` gives the right badge; the other differences come from the smaller chunks, which change the rounding of a few answers.
- The first run of this test found a startup race: listings that arrived while the offscreen page was still loading got an error badge (6 to 73 of them per page, depending on timing). Fixed by having every listing wait on the same page creation; 0 errors in every run since.

### Converting without MLC

The released `mlc_llm convert_weight` was not usable here:
- its macOS and Linux nightlies crash while compiling the quantize kernel (mismatched package versions);
- the stable release fails on a missing symbol;
- it has no LFM2 support.

`research/train/mlc_quantize.py` writes q4f16_1 itself:
- groups of 32 weights, scale = max|w| / 7, 4-bit values packed eight to a uint32;
- the tensor layout (names, shards, offsets), `mlc-chat-config.json` and the tokenizer are copied from the prebuilt WebLLM model of the same base, so the browser runs the model library WebLLM already ships.

On the untrained base models, it reproduces the prebuilt files **byte for byte**: 4 Qwen shards and 6 LFM shards checked, covering every tensor type. The two prebuilt files were made by different MLC builds whose float16 arithmetic differs in the last bit (the script handles both):
- Qwen: scale × float16(1/7), round half up;
- LFM: scale ÷ 7, round half to even.

### One pitfall

The bench first sent Qwen3's `enable_thinking: false` switch to every model. For LFM it put an empty `<think></think>` block in front of the answer, which LFM never saw in training. 12 of 145 answers then came out as `key:value` lines instead of JSON. Sending the switch only to Qwen fixed it.

## Next

1. ~~Pick the student~~ LFM2.5 1.2B was the default until the rules replaced it. In the user's own Chrome it was clearly faster and made the page lag less. Qwen stays selectable. The trade-offs were:
   - **LFM2.5 1.2B** if speed and download size matter most;
   - **Qwen3 1.7B** for the extra 3 points and the Apache 2.0 licence.
   - LFM's licence ([LFM Open License v1.0](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/blob/main/LICENSE)) allows use, fine-tuning and redistribution, and commercial use only below $10M annual revenue (§5). A published fine-tune must ship the licence, mark the changed files and keep the notices (§4). The repository could then be "code under MIT, model under the LFM Open License", but not fully open source in the OSI sense. Not legal advice.
2. ~~Wire the student into the extension~~ Done. The options page downloads either one and switches it on. An amount not found in the listing is left out of the total and the badge shows `od`.
3. Measure on a slower machine than the M4 Pro.
4. ~~Publish the students~~ Done: the 4-bit WebLLM builds are on Hugging Face ([LFM2.5 1.2B](https://huggingface.co/YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC), [Qwen3 1.7B](https://huggingface.co/YgLK100/tldr-flat-qwen3-1.7b-q4f16_1-MLC)) with model cards (`research/hf/upload.py`). The listing data stays private: it contains landlords' names and phone numbers.

The model shares the GPU with Chrome's drawing of every tab, so pages stutter while it reads a prompt. The extension holds the next listing until the user has stopped scrolling or typing for 0.4 s, and reads prompts in 256-token chunks instead of 1 024 (no measurable cost: 12 listings in 8.1 s vs 8.0 s). With 8 s of scrolling during extraction, the longest frame was 17 ms with the pause and 50 ms without (headless Chrome, which does not show the stutter seen in a normal window).

## Reproduce

```sh
python3 -I research/regex_baseline.py test                                                # regex baseline (tune on train/val only)
python3 -I research/regex_baseline.py test --compare research/data/runs/lfm2.5-1.2b-deepseek-q4f16_1-MLC-webllm/test_preds.jsonl   # regex vs a student
python3 -I research/teacher_candidates.py <key-file> deepseek/deepseek-v4.1-flash-1214   # score the teacher on the test set (OpenRouter key in a file)
python3 -I research/make_train_batches.py 50 5000                                         # batches for the teacher
python3 -I research/label_train.py <key-file>                                             # label the 5 000 listings
python3 -I research/check_train_labels.py                                                 # check the labels
python3 -I research/train/build_dataset.py                                                # SFT train/val/test JSONL in research/data/sft_deepseek
# train on Colab (research/train/colab_train.ipynb) or any 24 GB GPU (research/train/README.md)
research/train/eval_local.sh Qwen/Qwen3-1.7B qwen3-1.7b-deepseek                         # untrained short/long + trained, with latency
python research/train/export_webllm.py qwen3-1.7b-deepseek                                # merge + 4-bit for WebLLM; publish with research/hf/upload.py, then pin the new commit in src/student.ts
node research/browser-bench/student.mjs qwen3-1.7b-deepseek-q4f16_1-MLC                   # 145 listings in Chrome
uv run --with matplotlib python research/train/plot_loss.py
```

The listing data is not in the repository: it contains landlords' names and phone numbers.
