# TLDR Flat

### The real monthly cost of every OLX rental, computed locally in your browser.

Chrome MV3 · Local WebGPU model · No API key, no server

OLX is a large Polish classifieds site. Its rental prices often leave out the monthly admin fee (*czynsz*) and other fixed costs.

> OLX says 2 400 zł. The description says +600 zł czynsz and +50 zł internet. TLDR Flat says **3 050 zł**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/demo-dark.gif">
  <img src="docs/img/demo-light.gif" width="880" alt="TLDR Flat demo showing real monthly cost badges, breakdown tooltip with Alt quotes, and monthly budget filter on OLX">
</picture>

## How it works

OLX's "Czynsz (dodatkowo)" field is often missing or a `0`/`1 zł` placeholder while the real fees sit in the description. TLDR Flat runs a small fine-tuned language model locally in Chrome (WebGPU) on each listing, drops any amount not actually present in the text, and puts the fixed monthly cost on the card.

| UI | Meaning |
|---|---|
| `3 950 zł` | Full fixed monthly cost: rent + stated admin fee + mandatory extras |
| `od 3 950 zł` | Lower bound (amber): admin fee not stated, or an unverified amount was dropped |
| `⚡` | Additional utilities billed by usage (not in the total) |
| **Hover / `Alt`** | Itemized breakdown, deposit, and lease length; hold `Alt` for listing quotes ([all states](docs/badge.md)) |
| **Budget filter** | Flats above your monthly limit grey out and drop to the bottom; remembered across pages |

## Results

I fine-tuned two small models with LoRA on 4 717 listings labeled by DeepSeek V4.1 Flash, then tested them on 145 other listings. An LLM drafted the test labels and I reviewed them one by one. The fine-tuned models ran in Chrome on an M4 Pro, quantized to 4 bits.

| | Monthly total right | Whole badge right | Median time per listing |
|---|---|---|---|
| OLX's own numbers (price + czynsz field) | 64.8% | 22.8% | – |
| No model (tuned regex rules on the description) | 85.5% | 77.9% | 1 ms |
| Best untrained small model (Qwen3 1.7B, long prompt) | 59.3% | 35.2% | – |
| **LFM2.5 1.2B, fine-tuned (default)** | **91.7%** | **86.9%** | **0.62 s** |
| Qwen3 1.7B, fine-tuned | 92.4% | 89.7% | 1.07 s |
| DeepSeek V4.1 Flash (the teacher, via API) | 98.6% | 96.6% | – |

**Is the model worth it?** For this extension alone, the regex would probably be enough: it's instant and needs no 600+ MB download. I built the model to see how far a small fine-tuned LLM could go in the browser. What it adds is mostly fewer large errors: LFM's total is off by more than 100 zł on 7 of the 145 listings, the regex's on 18.

"Whole badge" means the total, the `od` marker and the `⚡` are all right. With 145 listings, the gap between the two fine-tuned models is within noise. Method, error analysis and caveats: [fine-tuning results](docs/fine-tuning-results.md).

## Install

Requires Chrome 124+ with WebGPU. The extension's UI is in Polish.

1. Download the model weights from Hugging Face ([LFM2.5 1.2B](https://huggingface.co/YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC), 663 MB; [Qwen3 1.7B](https://huggingface.co/YgLK100/tldr-flat-qwen3-1.7b-q4f16_1-MLC), 984 MB; either one is enough):
   ```sh
   pip install -U huggingface_hub
   hf download YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC --local-dir research/data/export/lfm2.5-1.2b-deepseek-q4f16_1-MLC
   hf download YgLK100/tldr-flat-qwen3-1.7b-q4f16_1-MLC --local-dir research/data/export/qwen3-1.7b-deepseek-q4f16_1-MLC
   ```
2. Build the extension (copies the weights and downloads WebLLM's compiled library once per model):
   ```sh
   npm install
   npm run build
   ```
3. Open `chrome://extensions`, enable Developer mode, click "Load unpacked", and select `dist/`.
4. Open an OLX flat rental search under `https://www.olx.pl/nieruchomosci/mieszkania/wynajem/` (sales and mixed pages are left alone).
5. Optional: pick the model on the options page: LFM2.5 1.2B (default, ~0.6 s/listing, lighter) or Qwen3 1.7B (slightly more accurate, ~1 s/listing).

## Privacy

Nothing leaves the browser. The model runs locally and the weights ship inside the extension; results are cached in the browser's IndexedDB. No analytics, no servers, no API key.

## Limits

- Listings come from the state OLX embeds in the page. After client-side navigation (pagination, filters) the extension fetches the new page's HTML to read it again.
- The test set is small, so the scores may be slightly optimistic.
- The model gets the whole badge right on about 88% of listings (LFM; Qwen about 90%). The grounding check proves an amount is in the listing, not that it is the right one.
- The model loads a few seconds after the first listing; it is unloaded after 10 idle minutes to free GPU memory. It shares the GPU with Chrome's drawing of the page, so it waits while you scroll or type.

## Development

```sh
npm test            # node --test on the pure functions
npm run typecheck
```

| File | Role |
|---|---|
| `src/domain.ts` | Shared types |
| `src/olx-state.ts` | Parses the listing state embedded in the OLX page |
| `src/student.ts` | Model configs, prompt, answer parsing, and grounding check |
| `src/costs.ts` | Sums fixed monthly costs (`monthlyTotal`) |
| `src/offscreen.ts` | Runs WebLLM inside a hidden extension page |
| `src/background.ts` | Request routing and caching |
| `src/cache.ts` | IndexedDB cache |
| `src/content.ts` | Badges, tooltip, and budget filter on OLX |
| `src/options.ts` | Model picker UI |

## Docs

- [Extraction spec](docs/extraction-spec.md): fields, labeling rules, and what code vs. the model extracts
- [Fine-tuning results](docs/fine-tuning-results.md): teacher choice, LoRA training, accuracy, and speed
- [Decision log](docs/decisions.md): step-by-step history and why each choice was made
- [Badge states](docs/badge.md): examples of every badge and tooltip state
- [Research & eval](research/README.md): scripts and evidence that extraction works

## License

The code is under the [MIT License](LICENSE). The model weights on Hugging Face keep their base models' licences: Apache 2.0 for Qwen3 1.7B and the [LFM Open License v1.0](https://huggingface.co/YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC/blob/main/LICENSE) for LFM2.5 1.2B, which limits commercial use to organisations with less than $10M annual revenue. The training data is not published: the listings contain landlords' names and phone numbers.
