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

## Docs

- [Extraction spec](docs/extraction-spec.md) — fields, labeling rules, and what code vs. the model extracts
- [Fine-tuning results](docs/fine-tuning-results.md) — teacher choice, LoRA training, accuracy, and speed
- [Decision log](docs/decisions.md) — step-by-step history and why each choice was made
- [Badge states](docs/badge.md) — examples of every badge and tooltip state
- [Research & eval](research/README.md) — scripts and evidence that extraction works

## Install

```sh
npm install
npm run build
```

The model weights are not in the repository. The build copies them from `research/data/export/<model>-deepseek-q4f16_1-MLC`, which `research/train/export_webllm.py` writes (see the training README), and downloads WebLLM's compiled library for each model once.

Open `chrome://extensions`, enable Developer mode, choose "Load unpacked" and select `dist/`. Visit an OLX flat rental search under `https://www.olx.pl/nieruchomosci/mieszkania/wynajem/`. Other pages, including flats for sale and the general flats page that mixes rentals with sales, are left alone. The options page picks the model: LFM2.5 1.2B (default, about 0.6 s per listing, lighter on the browser) or Qwen3 1.7B (slightly more accurate, about 1 s). Needs Chrome 124 or newer with WebGPU. The extension's interface is in Polish.

## Development

```sh
npm test            # node --test on the pure functions
npm run typecheck
```

Source layout: `src/domain.ts` (types), `src/olx-state.ts` (parses the page's inline state), `src/student.ts` (the models, their prompt, answer parsing and the grounding check), `src/costs.ts` (`monthlyTotal`), `src/offscreen.ts` (runs the model with WebLLM in a hidden extension page), `src/background.ts` (cache and routing), `src/cache.ts` (IndexedDB), `src/content.ts`, `src/options.ts`.

## Privacy

Nothing leaves the browser. The model runs locally and the weights ship inside the extension; results are cached in the browser's IndexedDB. No analytics, no servers, no API key.

## Limits

- Listings come from the state OLX embeds in the page. After client-side navigation (pagination, filters) the extension fetches the new page's HTML to read it again.
- The model gets the whole badge right on about 88% of listings (LFM; Qwen about 90%). The grounding check proves an amount is in the listing, not that it is the right one.
- The model loads a few seconds after the first listing; it is unloaded after 10 idle minutes to free GPU memory. It shares the GPU with Chrome's drawing of the page, so it waits while you scroll or type.
