# Decisions

TLDR Flat started as a proof of concept on an API and moved to a fine-tuned model running in the browser. It now uses regex rules by default, with the model as an option. Each entry below records one choice: the situation, the decision, the reason, and what it costs. Accuracy and speed figures come from [fine-tuning-results.md](fine-tuning-results.md). The labeling rules are in [extraction-spec.md](extraction-spec.md).

## Timeline

| Date | Step | Decisions |
|---|---|---|
| 2026-12-15 | Proof of concept: badges from Claude Haiku through OpenRouter | [1](#1-read-listings-from-the-pages-own-state), [2](#2-the-model-reads-the-code-adds), [3](#3-every-amount-must-be-in-the-listing), [4](#4-api-model-for-the-proof-of-concept) |
| 2026-12-15 | Spec and human-reviewed test set | [5](#5-the-spec-is-the-source-of-truth), [6](#6-a-held-out-human-reviewed-test-set) |
| 2026-12-15 | Small models tried untrained: not good enough | [7](#7-replace-the-api-with-a-small-model-in-the-browser) |
| 2026-12-16 | Teacher chosen, 5 000 training listings labeled | [8](#8-deepseek-as-the-teacher), [9](#9-filter-training-labels-and-remove-leaks) |
| 2026-12-16 | LoRA training of two students on Colab | [10](#10-a-compact-answer-from-a-one-sentence-prompt), [11](#11-lora-in-bf16-best-checkpoint), [12](#12-two-students-qwen3-17b-and-lfm25-12b) |
| 2026-12-16 | Students converted and run in Chrome | [13](#13-own-4-bit-converter-reuse-webllms-compiled-libraries), [14](#14-each-model-gets-exactly-its-training-chat-format) |
| 2026-12-16 | Renamed RentReveal to TLDR Flat | [15](#15-rename-to-tldr-flat) |
| 2026-12-16 | Student wired into the extension, OpenRouter removed | [16](#16-weights-ship-inside-the-extension), [17](#17-the-model-runs-in-an-offscreen-document), [18](#18-grounding-check-in-the-extension) |
| 2026-12-16 | LFM by default, page kept smooth while the model runs | [19](#19-lfm-as-the-default), [20](#20-keep-the-page-smooth-while-the-model-runs) |
| 2026-12-28 | Regex baseline measured, after the fact | [22](#22-a-regex-baseline-measured-last) |
| 2026-12-29 | Rules by default, models downloaded on request | [23](#23-rules-by-default-the-model-on-request) |

## Extension

### 1. Read listings from the page's own state

- **Context:** a search page shows about 40 listings. Opening each one to read its description would mean 40 extra requests per page.
- **Decision:** parse `window.__PRERENDERED_STATE__`, which OLX embeds in the search page with every listing's price, czynsz field and full description (`src/olx-state.ts`). After client-side navigation (pagination, filters) that state is stale, so the extension fetches the new URL's HTML once and parses it again.
- **Cost:** this depends on an undocumented OLX structure, and a redesign would break it.

### 2. The model reads, the code adds

- **Context:** OLX's "Czynsz (dodatkowo)" field is missing or a 0/1 zł placeholder on about a quarter of listings, while the description states the real fees.
- **Decision:** the model only reports the parts (rent, admin fee and its status, fixed extras, whether utilities are billed by usage, deposit). `monthlyTotal` in `src/costs.ts` adds them. Missing fees are flagged instead of guessed: `+?` for an unknown admin fee, `⚡` for usage-billed utilities that are not in the total.
- **Why:** small models make mistakes when they add, and the user could not check a total without its parts. The flags show what is missing from the total.
- **Also:** the budget bar sorts with CSS `order` instead of moving OLX's React nodes. A total can only grow (price + field first, then the model's answer), so a flat over the limit never comes back under it.

### 3. Every amount must be in the listing

- **Context:** a language model can invent a number that looks plausible.
- **Decision:** the proof of concept required a verbatim quote for each amount and dropped any whose quote was not in the listing. The student has no quotes (see [10](#10-a-compact-answer-from-a-one-sentence-prompt)), so a grounding check replaced the quotes. The amount's digits must appear in the listing text (`amountInText` in `src/costs.ts`).
- **Cost:** the check proves that the number is in the listing, but not that it is the right one.

### 4. API model for the proof of concept

- **Decision:** Claude Haiku through OpenRouter, with the user's own key, one call per listing, answers cached in IndexedDB under a hash of the listing, model and prompt.
- **Why:** this was the fastest way to find out whether the idea works. On 20 hand-labeled Kraków listings Haiku got 20 of 20 totals right, and price + field got 14 (`research/README.md`).
- **Cost:** it needs an API key, costs money per listing, and sends listing text to a third party. It was removed in [16](#16-weights-ship-inside-the-extension).

## Data

### 5. The spec is the source of truth

- **Context:** listings are messy: zaliczki, seasonal fees, two rents in one text, multi-unit offers, Polish and English sections that disagree.
- **Decision:** every edge case met while labeling becomes a written rule in `extraction-spec.md` first, then in the prompts and the labeling page in the same commit. About 30 rules came out of this.
- **Decision:** a listing that a careful reader could total two ways is marked ambiguous and left out of scoring, instead of being forced into a label. The test set would otherwise measure noise.
- **Reverted once:** "rent plus an all-in total gives the admin fee as the difference" (b2decdd, reverted in 2474d13). The extension only accepts amounts that appear in the text, and a computed difference does not appear there.

### 6. A held-out, human-reviewed test set

- **Decision:** 148 listings, 37 each from Warszawa, Wrocław, Gdańsk and Poznań, drawn with a fixed seed. An LLM drafted the labels and a person confirmed or corrected each one before any model was scored on them. 3 are ambiguous, so 145 count.
- **Why:** the first eval used the same Kraków listings the prompt was written from, which makes the score too high. This test set uses other cities.
- **Check:** a blind run of the same LLM, without the labels or drafts, disagreed on 6 listings. 2 of those were labeling errors, and they were fixed.
- **Cost:** a reviewer tends to accept a draft. The final badge matches the draft on 140 of 145 listings.

## Model

### 7. Replace the API with a small model in the browser

- **Context:** the API needs a key and money, and sends listings out of the browser.
- **Tried first:** small models untrained, with a short and a long prompt. The best, Qwen3 1.7B with the long prompt, got 35.2% of badges right, and fewer totals than price + field (59.3% vs 64.8%).
- **Decision:** distill. A large model labels thousands of listings and a small one learns from them with LoRA.
- **Missed:** regex rules were not tried at this point. They later got 77.9% of badges right (see [22](#22-a-regex-baseline-measured-last)).

### 8. DeepSeek as the teacher

- **Context:** on the 145 test listings Opus, Sonnet and Gemini were within noise of each other (98–99% totals). DeepSeek V4.1 Flash, with the whole spec as its prompt, got 98.6% of totals and 96.6% of whole badges.
- **Decision:** DeepSeek V4.1 Flash through OpenRouter labeled the 5 000 training listings in batches of 50 (`research/label_train.py`), with requests routed to third-party hosts only.
- **Why:** its MIT licence allows training other models on its output, and it is 1–2 points behind the best. The test set cost $0.05 and the 5 000 labels $1.55. That was good enough, so the other permissively licensed candidates were not run.

### 9. Filter training labels and remove leaks

- **Decision:** `research/check_train_labels.py` and `build_dataset.py` drop any label with an amount that is not in the listing, a quote that is not verbatim, or a stated admin fee of 0. This dropped 24 labels. The teacher marked 13 more as ambiguous because the text contradicts itself, and those were dropped too.
- **Decision:** test listings, the earlier Kraków listings and reposted copies of any of them (matched by text hash) are removed from the training pool, so no test listing is in the training data.

### 10. A compact answer from a one-sentence prompt

- **Decision:** the student returns `{"rent","admin_status","admin","extras":[...],"metered","deposit"}` and gets a one-sentence system prompt (`STUDENT_SYSTEM` in `src/student.ts`). The student learned the rules in training, so the prompt stays fixed.
- **Why:** in the browser, reading the prompt takes more than half of the time. The long rules prompt with examples is 1 379 tokens against 540 for the short one, and took 730 ms against 293 ms to first token on the Mac. Quotes would make the answer several times longer to write.
- **Cost:** there are no quotes to show, so the tooltip shows a snippet of the listing around each amount instead.

### 11. LoRA in bf16, best checkpoint

- **Decision:** rank 16, alpha 32, all linear layers, 3 epochs, learning rate 2e-4 cosine, effective batch 16, loss on the answer tokens only, keep the checkpoint with the lowest validation loss.
- **Why not QLoRA:** both models fit in bf16 in the Colab L4's 24 GB, and bf16 avoids the quantization error during training.
- **No early stopping:** Qwen's validation loss is lowest at the end of epoch 3, while LFM's is lowest at epoch 2 and the third epoch overfits mildly. Keeping the best checkpoint avoids those weights. Early stopping would have saved LFM a third of its training time.

### 12. Two students: Qwen3 1.7B and LFM2.5 1.2B

- **Why these two:** both have a prebuilt WebLLM model library (see [13](#13-own-4-bit-converter-reuse-webllms-compiled-libraries)) and are small enough for a browser.
- **Result:** after LoRA and 4-bit, Qwen gets 92.4% of totals and 89.7% of whole badges right in Chrome, and LFM 91.7% and 86.9%. The 4-listing gap is within noise. LFM is 1.7× faster (0.62 s vs 1.07 s per listing) and a third smaller (663 MB vs 980 MB).
- **Licence:** Qwen3 is Apache 2.0. LFM's licence allows commercial use only below $10M annual revenue, and a fine-tune must keep it.

### 13. Own 4-bit converter, reuse WebLLM's compiled libraries

- **Context:** MLC's `convert_weight` crashed on macOS and in Linux Docker (mismatched nightly packages), the stable release failed on a missing symbol, and it has no LFM2 support.
- **Decision:** `research/train/mlc_quantize.py` writes the q4f16_1 format itself and copies the tensor layout, config and tokenizer from the prebuilt WebLLM model of the same base. The browser then runs the compiled library (wasm) WebLLM already ships, so nothing has to be compiled.
- **Proof:** on the untrained bases it reproduces the prebuilt files byte for byte (4 Qwen and 6 LFM shards checked). The two prebuilt files round differently in the last bit, so the script supports both styles: Qwen multiplies by float16(1/7) and rounds half up, and LFM divides by 7 and rounds half to even.

### 14. Each model gets exactly its training chat format

- **Context:** the browser bench first sent Qwen3's `enable_thinking: false` switch to both models. LFM then saw an empty `<think></think>` block it never saw in training, and 12 of 145 answers came out as `key:value` lines instead of JSON.
- **Decision:** the switch goes only to Qwen (`thinkingSwitch` in `src/student.ts`). Qwen's empty think block in the answer is stripped before parsing, as the evaluation script does.

## Shipping

### 15. Rename to TLDR Flat

- **Why:** the name is shorter and says what the extension does (the monthly cost of a flat in one line). The repository is `YgLK/tldr-flat`, and the README is in English.
- **Cost:** the IndexedDB name changed, so cached answers from before were dropped once.

### 16. Weights ship inside the extension

*Replaced by [23](#23-rules-by-default-the-model-on-request): the weights are now downloaded on request.*

- **Decision:** the build copies both students and their WebLLM libraries into `dist/models/<id>/resolve/main/` (copy-on-write clones, so no extra disk on APFS). OpenRouter, the API key and the spend tracking are removed.
- **Why:** nothing leaves the browser and the extension downloads nothing at run time. WebLLM normally caches downloads with the Cache API, which refuses `chrome-extension://` URLs, and caching files that are already local would only copy them. `src/offscreen.ts` hands WebLLM a cache that reads the bundled files directly.
- **Cost:** `dist/` is 1.6 GB and the weights are not in git, so a build first downloads them from Hugging Face into `research/data/export/` (README) or exports them from the training pipeline. Publishing to the Web Store would need the extension to download the weights at run time instead.

### 17. The model runs in an offscreen document

- **Context:** an MV3 service worker can be stopped after 30 s without events, which would drop a loaded model and force a reload of several seconds.
- **Decision:** a hidden offscreen page (`offscreen.html`) holds the engine and answers one listing at a time. The service worker checks the cache, creates the page on the first miss and forwards listings to it. While requests are waiting, it calls an extension API every 20 s so that Chrome does not stop it.
- **Also:** the engine is unloaded after 10 idle minutes to free GPU memory.
- **Fixed later:** `hasDocument()` turns true as soon as creation starts, before the page's script listens. Checking it per listing let listings that arrived during loading fail with "Receiving end does not exist" (6 to 73 error badges on a fresh page). Every listing now awaits one shared creation, with a short retry if the page is gone.

### 18. Grounding check in the extension

- **Decision:** before an answer is shown, each amount goes through the grounding check from [3](#3-every-amount-must-be-in-the-listing):
  - a rent that is not in the listing falls back to the price;
  - an admin fee that is not falls back to unknown (`+?`);
  - an extra that is not is left out of the total.
  
  Each dropped amount is named in the tooltip and adds `+?` to the badge.
- **Why:** a wrong total is worse than an incomplete total that the badge marks as incomplete. On the test set 98.6% (Qwen) and 100% (LFM) of answers pass the check.

### 19. LFM as the default

*Replaced by [23](#23-rules-by-default-the-model-on-request): the rules are now the default.*

- **Decision:** LFM2.5 1.2B is the default, and Qwen3 1.7B stays selectable on the options page.
- **Why:** in my own Chrome, LFM was clearly faster and made the page lag less. The accuracy gap is within noise (see [12](#12-two-students-qwen3-17b-and-lfm25-12b)).
- **Cost:** the LFM licence ([12](#12-two-students-qwen3-17b-and-lfm25-12b)) matters if the weights are ever published or used commercially.

### 20. Keep the page smooth while the model runs

- **Context:** the model shares the GPU with Chrome's drawing of every tab. While it reads a prompt, Chrome cannot paint, and the page stutters on scroll.
- **Decision 1:** the content script reports scrolling and typing. The offscreen page starts no new listing until the user has been still for 0.4 s. With 8 s of scrolling during extraction, the longest frame was 17 ms with the pause and 50 ms without. The run took 7 s longer because the model waited.
- **Decision 2:** prompts are read in chunks of 256 tokens instead of the library's compiled 1 024, so Chrome can draw between them. 12 listings took 8.1 s against 8.0 s, so the cost is not measurable.
- **Cost:** WebLLM has no option for the chunk size. The extension sets it on WebLLM's internal pipeline after loading, so `@mlc-ai/web-llm` is pinned to 0.2.89. Headless Chrome did not show the stutter at all, so I could only confirm the effect on a normal window by looking at it.

### 21. "od" instead of "+?", and a tooltip laid out like a bill

- **Context:** `+?` did not say which way the uncertainty went, and the tooltip was one block of text: warnings first, then each amount followed by a long quote from the listing.
- **Decision:** when the total leaves something out (admin fee unknown, or an amount dropped by the grounding check in [18](#18-grounding-check-in-the-extension)), the badge reads `od 2 850 zł` on an amber pill instead of green, and the tooltip total reads "Co najmniej". The tooltip has sections (co miesiąc, jednorazowo, umowa), amounts aligned right, the total under a rule, and what is not counted in yellow under the total. Quotes are hidden, and holding Alt while hovering shows them.
- **Why:** "od" is how Polish prices already say "at least", and the budget filter already treats the total as a lower bound. The colour lets a user see incomplete totals while scrolling. The `metered` indicator stays separate because almost every listing has usage-billed utilities. Counting them as missing would put "od" on nearly every badge.

## Evaluation

### 22. A regex baseline, measured last

- **Context:** until now the only baseline without a model was price + czynsz field (22.8% of badges right), which never reads the description. That made the gain from fine-tuning look larger than it is.
- **Decision:** have an LLM write regex rules for the same task (`research/regex_baseline.py`), tune them on the training listings only, freeze them, and run them once on the test set. They get 77.9% of badges right, against 86.9% for LFM and 89.7% for Qwen.
- **Consequence:** the model stays, mainly because it makes fewer large errors: 7 totals off by more than 100 zł, against 18. Rules would be a reasonable first version, with no download, but about 200 lines of dense patterns are hard to read and to extend.
- **In hindsight:** the rules could not have come first, because the edge cases only became clear while reviewing the listings. But once the spec and the labels existed, this should have come before any training, as the number to beat.

### 23. Rules by default, the model on request

- **Context:** the regex rules get 77.9% of badges right in about 1 ms, with nothing to download ([22](#22-a-regex-baseline-measured-last)). LFM gets 86.9% and Qwen 89.7%, but they are downloads of 663 MB and 980 MB and keep the GPU busy. That is too much to ask of everyone before the first badge.
- **Decision:** the content script runs the rules (`src/rules.ts`). On the options page the user can download a model from Hugging Face, and the extension then uses that model. The badge shows the rules' answer in grey until the model answers. If the model fails, the rules' answer stays.
- **Budget filter:** it uses the rules' total when no model is on. With a model on, it uses OLX's own numbers until the model answers.
- **Download:** the options page fetches the files into WebLLM's caches, so it has to stay open. An interrupted download continues from the files already there. The URL names a fixed commit, so a later push to the repository cannot change what the extension downloads. The first version downloaded in the hidden page and kept going after the options tab was closed. That needed extra messages between the options page, the background worker and the hidden page, which was too much code for the benefit.
- **One hidden page per model:** the page runs the model named in its URL. It closes when idle or when the user goes back to the rules, which frees the GPU memory. The background worker sends it one listing at a time, so this replaces the shared page creation described in [17](#17-the-model-runs-in-an-offscreen-document).
- **Not downloaded:** each model's compiled library (wasm) is code, and Chrome does not let an extension load code from outside. Both libraries stay in the build (13 MB).
- **One set of rules:** the Python version is gone. `research/regex_baseline.py` now scores `src/rules.ts` itself, and the test score is the same.
- **Consequence:** the build shrinks from 1.6 GB to 20 MB. By default 22% of badges have something wrong, against 13% with LFM.

## Not done (yet)

- **Mine hard examples.** Label listings where the model and the rules disagree, give the same examples to both, and compare them on a new test set.
- **Trim translated sections before the model.** 12% of listings repeat the text in English. Removing it would shorten the prompt. This is only worth doing if speed is a problem.
- **Process visible listings first** and **add short breaks between listings.** Both are worth trying if the page still stutters.
- **Measure on a slower machine** than the M4 Pro.
