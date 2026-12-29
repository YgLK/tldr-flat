# TLDR Flat

### The real monthly cost of every OLX rental, computed locally in your browser.

Chrome MV3 · Instant rules, optional local WebGPU model · No API key, no server

OLX is a large Polish classifieds site. Its rental prices often leave out the monthly admin fee (*czynsz*) and other fixed costs.

> OLX says 2 400 zł. The description says +600 zł czynsz and +50 zł internet. TLDR Flat says **3 050 zł**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/demo-dark.gif">
  <img src="docs/img/demo-light.gif" width="880" alt="TLDR Flat demo showing real monthly cost badges, breakdown tooltip with Alt quotes, and monthly budget filter on OLX">
</picture>

## How it works

The "Czynsz (dodatkowo)" field on OLX is often missing or holds a `0` or `1 zł` placeholder, while the real fees are in the description. TLDR Flat reads the description, drops any amount that is not in the text, and puts the fixed monthly cost on the card.

By default, regex rules read the description in about 1 ms per listing. On the options page you can download a small language model that I fine-tuned for this task. It is more accurate and runs locally in Chrome on WebGPU.

| UI | Meaning |
|---|---|
| `3 950 zł` | Full fixed monthly cost: rent + stated admin fee + mandatory extras |
| `od 3 950 zł` | Lower bound, shown in amber. The admin fee is not stated, or an amount was left out because it is not in the listing |
| `⚡` | Some utilities are billed by usage. They are not in the total |
| Grey `3 950 zł …` | The rules' answer, shown while a downloaded model is still working |
| **Hover / `Alt`** | The breakdown, the deposit, and the lease length. Hold `Alt` to see quotes from the listing ([all states](docs/badge.md)) |
| **Budget filter** | Flats above your monthly limit turn grey and move to the bottom. The limit is remembered across pages |

## Results

I fine-tuned two small models with LoRA on 4 717 listings labeled by DeepSeek V4.1 Flash, then tested them on 145 other listings. An LLM drafted the test labels and I reviewed them one by one. The fine-tuned models ran in Chrome on an M4 Pro, quantized to 4 bits.

| | Monthly total right | Whole badge right | Median time per listing |
|---|---|---|---|
| OLX's own numbers (price + czynsz field) | 64.8% | 22.8% | – |
| Regex rules on the description (default) | 85.5% | 77.9% | 1 ms |
| Best untrained small model (Qwen3 1.7B, long prompt) | 59.3% | 35.2% | – |
| **LFM2.5 1.2B, fine-tuned** | **91.7%** | **86.9%** | **0.62 s** |
| Qwen3 1.7B, fine-tuned | 92.4% | 89.7% | 1.07 s |
| DeepSeek V4.1 Flash (the teacher, via API) | 98.6% | 96.6% | – |

**Is the model worth it?** For most people the regex is probably enough. It takes 1 ms and needs no 600+ MB download, so it is the default. I built the model to see how far a small fine-tuned LLM could go in the browser. Its main gain is fewer large errors. LFM's total is off by more than 100 zł on 7 of the 145 listings, and the regex's total on 18.

"Whole badge" means the total, the `od` marker and the `⚡` are all right. With 145 listings, the gap between the two fine-tuned models is within noise. The [fine-tuning results](docs/fine-tuning-results.md) cover the method, the errors and the caveats.

## Install

Requires Chrome 124+. The extension's UI is in Polish.

1. Build the extension. The first build downloads 13 MB of WebLLM's compiled libraries.
   ```sh
   npm install
   npm run build
   ```
2. Open `chrome://extensions`, enable Developer mode, click "Load unpacked", and select `dist/`.
3. Open an OLX flat rental search under `https://www.olx.pl/nieruchomosci/mieszkania/wynajem/`. The extension does nothing on pages that include flats for sale.
4. Optional: download a model on the extension's options page. This needs WebGPU. Keep the page open until the download finishes. The model then switches on. You can delete it or go back to the rules at any time.
   - [LFM2.5 1.2B](https://huggingface.co/YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC): 663 MB, about 0.6 s per listing, uses the GPU less
   - [Qwen3 1.7B](https://huggingface.co/YgLK100/tldr-flat-qwen3-1.7b-q4f16_1-MLC): 980 MB, about 1 s per listing, scored slightly higher on the test set

## Privacy

Listings never leave the browser. The rules and the models both run locally, and the extension caches the models' answers in its own storage. It contacts Hugging Face only to download a model you asked for. It has no analytics, no server and no API key.

## Limits

- Listings come from the state OLX embeds in the page. After client-side navigation (pagination, filters) the extension fetches the new page's HTML to read it again.
- The test set has only 145 listings and I also used it to compare models, so the scores may be slightly optimistic.
- The rules get the whole badge right on about 78% of listings, LFM on about 87% and Qwen on about 90%. The extension checks that each amount is in the listing, but it cannot tell whether it is the right one.
- A model takes a few seconds to load for the first listing. The extension closes it after 10 idle minutes to free GPU memory. Chrome draws the page on the same GPU, so the model waits while you scroll or type.

## Development

```sh
npm test            # node --test on the pure functions
npm run typecheck
```

| File | Role |
|---|---|
| `src/domain.ts` | Shared types |
| `src/olx-state.ts` | Parses the listing state embedded in the OLX page |
| `src/rules.ts` | The regex rules, used by default |
| `src/student.ts` | Model settings, prompt, and answer format |
| `src/costs.ts` | Checks an answer against the listing (`toCosts`) and sums the fixed monthly costs (`monthlyTotal`) |
| `src/offscreen.ts` | Runs a model with WebLLM inside a hidden extension page |
| `src/weights.ts` | Downloads and deletes the weights |
| `src/settings.ts` | Which extractor is on and which models are downloaded |
| `src/background.ts` | Sends listings to the model and caches its answers |
| `src/cache.ts` | Cache of the models' answers |
| `src/content.ts` | Badges on OLX |
| `src/tooltip.ts` | The breakdown shown on hover |
| `src/budget.ts` | The budget bar and filter |
| `src/options.ts` | Options page: pick, download and delete models |

## Docs

- [Extraction spec](docs/extraction-spec.md): the fields, the labeling rules, and who extracts what
- [Fine-tuning results](docs/fine-tuning-results.md): teacher choice, LoRA training, accuracy, and speed
- [Decision log](docs/decisions.md): the history and the reason for each choice
- [Badge states](docs/badge.md): examples of every badge and tooltip state
- [Research & eval](research/README.md): the first test of the idea, with its scripts

## License

The code is under the [MIT License](LICENSE). The model weights on Hugging Face keep their base models' licences: Apache 2.0 for Qwen3 1.7B and the [LFM Open License v1.0](https://huggingface.co/YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC/blob/main/LICENSE) for LFM2.5 1.2B, which limits commercial use to organisations with less than $10M annual revenue. The training data is not published because the listings contain landlords' names and phone numbers.
