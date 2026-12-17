# TLDR Flat

OLX says 2 400 zł. The description says +600 zł czynsz and +50 zł internet. TLDR Flat says **3 050 zł**.

A small AI model runs in your browser, reads every flat on an OLX search page and puts the real monthly cost on its card. No API key, no server: nothing leaves your machine.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/demo-dark.gif">
  <img src="docs/img/demo-light.gif" width="880" alt="TLDR Flat demo showing real monthly cost badges, breakdown tooltip with Alt quotes, and monthly budget filter on OLX">
</picture>

A Chrome extension (Manifest V3) for flat searches on OLX.

[Po polsku](README_pl.md)

OLX's "Czynsz (dodatkowo)" field is often missing or a 0/1 zł placeholder while the description states the real fees. TLDR Flat runs a small fine-tuned language model in your browser (WebGPU) that reads each listing and returns the rent, admin fee, other fixed payments, whether utilities are billed by usage, and the deposit. Code drops any amount that is not actually in the listing and sums the rest. Each listing card gets a badge such as `3 950 zł ⚡`:

- the number is rent + stated admin fee + mandatory fixed extras
- `od 3 950 zł` on an amber badge means the total is a lower bound: the admin fee is not stated anywhere, or the model gave an amount the listing does not contain and it was left out
- `⚡` means some utilities are billed by usage on top and are not in the total (which ones depends on the listing)
- hover the badge to see each item, the total, what is not counted, the deposit and the lease length; hold Alt while hovering to also see the piece of the listing each amount came from. Examples of every state: [docs/badge.md](docs/badge.md)

Above the results there is a monthly budget field. Flats whose best-known total exceeds it move to the bottom of the list and are greyed out. Before the model answers, the best-known total is the price plus OLX's fee field (placeholders of 0/1 zł ignored); totals only grow, so a flat over the limit never comes back under it. The limit is remembered between pages.

The fields, labeling rules, and who extracts what are defined in [docs/extraction-spec.md](docs/extraction-spec.md).
The proof of concept used Claude Haiku through OpenRouter. How the local model that replaced it was made (labeling, teacher choice, LoRA training, accuracy and speed) is in [docs/fine-tuning-results.md](docs/fine-tuning-results.md).

How it evolved, step by step, and why each choice was made: [docs/decisions.md](docs/decisions.md).

Evidence that extraction works is in `research/README.md`.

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
