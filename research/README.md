# Research: can an LLM recover the real monthly cost of an OLX flat?

Sample: one OLX search page, Kraków flat rentals, 52 listings (2026-12-15). The raw data is in `research/data/` and is not committed because the descriptions contain landlords' names and phone numbers.

## Findings

- The search page embeds every listing in `window.__PRERENDERED_STATE__`: price, the "Czynsz (dodatkowo)" field, area, rooms, district, coordinates and the full description. No per-listing request is needed.
- 12 of 52 listings have the fee field missing or set to 0/1 zł. Most of them state real monthly costs in the description.
- Only 4 of 52 have exact coordinates. The rest are district-level circles.

## Extraction eval

20 listings, hand-labeled with the fixed monthly total (rent + admin fee + fixed extras, excluding usage-metered utilities).

| Method | Correct total | Correct fee status |
|---|---|---|
| Price + fee field | 14/20 | n/a |
| anthropic/claude-haiku-5.5 | 20/20 | 19/20 |
| deepseek/deepseek-v4.1-flash | 20/20 | 19/20 |

Caveats: the prompt was written after reading these listings, and one person labeled them. The later [test set](../docs/fine-tuning-results.md#test-set) uses other cities, and its labels were reviewed before any model was scored.

## Scripts

- `parse.py page.html ads.json` extracts listings from a saved search page.
- `stats.py ads.json` counts missing or placeholder fee fields.
- `eval.py <openrouter-key-file> <model,model>` runs the labeled eval. Run from `research/`.
