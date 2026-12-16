# TLDR Flat

**The real monthly cost of a flat, in one line.** A Chrome extension (Manifest V3) for flat searches on OLX.

[Po polsku](README_pl.md)

OLX's "Czynsz (dodatkowo)" field is often missing or a 0/1 zł placeholder while the description states the real fees. TLDR Flat asks an LLM to extract the itemized costs with verbatim quotes from the listing, drops anything whose quote is not actually in the listing, and sums the rest in code. Each listing card gets a badge such as `3 950 zł +? ⚡`:

- the number is rent + stated admin fee + mandatory fixed extras
- `+?` means the admin fee is not stated anywhere
- `⚡` means some utilities are billed by usage on top and are not in the total (which ones depends on the listing)
- hover the badge to see each item with its quote

Above the results there is a monthly budget field. Flats whose best-known total exceeds it move to the bottom of the list and are greyed out. Before the model answers, the best-known total is the price plus OLX's fee field (placeholders of 0/1 zł ignored); totals only grow, so a flat over the limit never comes back under it. The limit is remembered between pages.

The fields, labeling rules, and who extracts what are defined in [docs/extraction-spec.md](docs/extraction-spec.md).
The work to replace the API model with a small model that runs in the browser (labeling, teacher choice, LoRA training, results) is in [docs/fine-tuning-results.md](docs/fine-tuning-results.md).

Evidence that extraction works is in `research/README.md`.

## Install

```sh
npm install
npm run build
```

Open `chrome://extensions`, enable Developer mode, choose "Load unpacked" and select `dist/`. Then open the extension's options page and enter your OpenRouter API key (model defaults to `anthropic/claude-haiku-5.5`). Visit an OLX flats search page under `https://www.olx.pl/nieruchomosci/mieszkania/`.

Without a key, badges show "ustaw klucz" ("set key") and link to the options page. The extension's interface is in Polish.

## Development

```sh
npm test            # node --test on the pure functions
npm run typecheck
```

Source layout: `src/domain.ts` (types), `src/olx-state.ts` (parses the page's inline state), `src/costs.ts` (quote validation and `monthlyTotal`), `src/openrouter.ts` and `src/prompt.ts` (LLM call), `src/cache.ts` (IndexedDB), `src/background.ts`, `src/content.ts`, `src/options.ts`.

## Privacy

The listing's title, price, rent field and description are sent to OpenRouter with your own API key, once per listing (results are cached in the browser's IndexedDB). Nothing else leaves the browser: no analytics, no other servers. The key is stored in `chrome.storage.local` on your machine, unencrypted. The options page shows your running OpenRouter spend (the `usage.cost` OpenRouter returns per call), stored locally and resettable.

## Limits

- Listings come from the state OLX embeds in the page. After client-side navigation (pagination, filters) the extension fetches the new page's HTML to read it again.
- The quote check proves the quote exists in the listing, not that the model read the amount correctly.
