---
license: $license$license_extra
base_model: $base_model
language:
- pl
library_name: mlc-llm
pipeline_tag: text-generation
tags:
- webllm
- mlc-llm
- q4f16_1
- lora
- information-extraction
- real-estate
---

# TLDR Flat: $name, 4-bit for WebLLM

[$base_model](https://huggingface.co/$base_model), fine-tuned with LoRA to read a Polish OLX flat rental listing and return its monthly costs as JSON. It is an optional model in [TLDR Flat](https://github.com/YgLK/tldr-flat), a Chrome extension that puts the real monthly cost (rent + czynsz + fixed extras) on every OLX rental card. It runs in the browser on WebGPU through [WebLLM](https://github.com/mlc-ai/web-llm), so no listing leaves the machine.

## Results

145 test listings from Warszawa, Wrocław, Gdańsk and Poznań, this 4-bit build in Chrome on an M4 Pro. An LLM drafted the test labels and a person reviewed each one.

| | This model | Baseline: regex rules | Teacher (DeepSeek V4.1 Flash) |
|---|---|---|---|
| Whole badge right (total, lower-bound flag, and metered flag) | $badge | 77.9% | 96.6% |
| Monthly total right | $total | 85.5% | 98.6% |
| Valid JSON | $valid | | |
| Every amount found in the listing text | $grounded | | |
| Time per listing (median / p95) | $latency | about 1 ms | |

Untrained, the base model gets $untrained of whole badges right with the full labeling rules in the prompt. The [fine-tuning results](https://github.com/YgLK/tldr-flat/blob/main/docs/fine-tuning-results.md) have the full write-up, including where the model is wrong.

## Use

The model expects exactly the prompt it was trained on.

System prompt:

```
Extract monthly rental costs and deposit from a Polish OLX flat listing. Return ONLY JSON: {"rent":int,"admin_status":"stated"|"none"|"unknown","admin":int,"extras":[int,...],"metered":bool,"deposit":int|null}.
```

User message (`null` when the czynsz field is empty):

```
TITLE: <title>
PRICE: <price> zł
FIELD czynsz (dodatkowo): <czynsz field>
DESCRIPTION:
<description>
```

The answer is one line. It is formatted here so it is easier to read:

```json
{
  "rent": 2400,
  "admin_status": "stated",
  "admin": 600,
  "extras": [50],
  "metered": true,
  "deposit": 2400
}
```

| Field | Meaning |
|---|---|
| `rent` | Monthly rent in zł |
| `admin_status` | `stated`: the admin fee (czynsz) is given. `none`: there is none. `unknown`: the listing does not say |
| `admin` | The admin fee in zł, 0 unless `stated` |
| `extras` | Other fixed monthly costs in zł (parking, internet, ...): amounts only, no names. Find each one in the listing text to see what it is |
| `metered` | `true` when usage-billed utilities (electricity, gas, water) come on top |
| `deposit` | The deposit in zł, `null` if not given |

The model never adds anything up. Your code sums `rent + admin + extras` for the monthly total.

With WebLLM, reusing the compiled library of the prebuilt base model (the architecture is unchanged):

```js
import { CreateMLCEngine, prebuiltAppConfig } from "@mlc-ai/web-llm";

const base = prebuiltAppConfig.model_list.find((m) => m.model_id === "$webllm_base");
const engine = await CreateMLCEngine("tldr-flat", {
  appConfig: { model_list: [{ ...base, model: "https://huggingface.co/$repo_id", model_id: "tldr-flat" }] },
});
const r = await engine.chat.completions.create({
  messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: listingMessage }],
  temperature: 0,
  max_tokens: 128,$extra_body
});
```

$model_note

## Training

- **Labels:** DeepSeek V4.1 Flash (MIT licence) labeled 5 000 OLX rental listings from 7 Polish cities, with the [extraction spec](https://github.com/YgLK/tldr-flat/blob/main/docs/extraction-spec.md) as its prompt. Labels with an amount not in the listing, or marked ambiguous, were dropped: 4 717 train, 246 validation. No test listing, or a repost of one, is in the training data.
- **LoRA:** rank 16, alpha 32, all linear layers, bf16, 3 epochs, learning rate 2e-4 (cosine), effective batch 16, loss on the answer tokens only, checkpoint with the lowest validation loss.
- **Conversion:** merged, then quantized to q4f16_1 in the layout of WebLLM's prebuilt `$webllm_base` by [`mlc_quantize.py`](https://github.com/YgLK/tldr-flat/blob/main/research/train/mlc_quantize.py).

The training data is not published because the listings contain landlords' names and phone numbers.

## Limitations

- Polish OLX flat rental listings only. Other sites, other languages and sale listings are out of scope.
- About 1 in $error_rate badges is wrong. The usual causes are borderline "usage-billed or not" wordings, seasonal admin fees, and listings that contradict themselves. Check every amount against the listing text before trusting it, as the extension does.
- The test set is small (145 listings) and was used for several decisions, so the scores may be slightly optimistic.
- The speed was measured on one machine (M4 Pro). Expect longer times on slower GPUs.

## Changes from the base model and licence

This is a modified version of [$base_model](https://huggingface.co/$base_model). Every weight file (`params_shard_*.bin`) was changed: a LoRA fine-tune was merged in and the weights were quantized to 4 bits. `tensor-cache.json` and `ndarray-cache.json` describe the new shards. `tokenizer*.json`$tokenizer_extra and `mlc-chat-config.json` come from WebLLM's prebuilt build of the same base model, unchanged.

$license_text
