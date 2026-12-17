# TLDR Flat

### The real monthly cost of every OLX rental — computed locally in your browser.

Chrome MV3 · Local WebGPU model · No API key, no server · [Po polsku](README_pl.md)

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

## Install

Requires Chrome 124+ with WebGPU. The extension's UI is in Polish.

1. **Export the model weights.** They are not committed to the repo — generate `research/data/export/<model>-deepseek-q4f16_1-MLC` with `research/train/export_webllm.py` (see the [training README](research/train/README.md)).
2. **Build the extension** (copies the exported weights and downloads WebLLM's compiled library once per model):
   ```sh
   npm install
   npm run build
   ```
3. **Load in Chrome:** open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/`.
4. **Browse OLX rentals:** visit `https://www.olx.pl/nieruchomosci/mieszkania/wynajem/` (other pages, including flats for sale and mixed search pages, are left alone).
5. **Choose a model (optional):** open the extension's options page to switch between **LFM2.5 1.2B** (default, ~0.6 s/listing, lighter) and **Qwen3 1.7B** (slightly more accurate, ~1 s/listing).

## Privacy

Nothing leaves the browser. The model runs locally and the weights ship inside the extension; results are cached in the browser's IndexedDB. No analytics, no servers, no API key.

## Limits

- Listings come from the state OLX embeds in the page. After client-side navigation (pagination, filters) the extension fetches the new page's HTML to read it again.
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

- [Extraction spec](docs/extraction-spec.md) — fields, labeling rules, and what code vs. the model extracts
- [Fine-tuning results](docs/fine-tuning-results.md) — teacher choice, LoRA training, accuracy, and speed
- [Decision log](docs/decisions.md) — step-by-step history and why each choice was made
- [Badge states](docs/badge.md) — examples of every badge and tooltip state
- [Research & eval](research/README.md) — scripts and evidence that extraction works
