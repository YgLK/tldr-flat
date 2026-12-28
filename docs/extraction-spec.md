# Extraction spec

This document defines every fact TLDR Flat shows about a listing, who produces it, and the rules for getting it right. The teacher prompt, the labeling page, the scorer, the regex rules, and the student model all follow it. When a rule changes, change it here first, then in every file listed under [Where each rule lives](#where-each-rule-lives).

## Fields

| Field | Meaning | Produced by | In the monthly total |
|---|---|---|---|
| `rent` | Base rent paid to the owner (odstępne, czynsz najmu, cena najmu) | Rules or model | Yes |
| `admin_status` | `stated`, `none`, or `unknown` | Rules or model | Decides whether `admin` counts |
| `admin` | Admin fee in zł (czynsz administracyjny, opłaty administracyjne, czynsz do spółdzielni) | Rules or model | Yes, when `admin_status` is `stated` |
| `extras` | Other fixed, mandatory monthly payments, as a list of amounts | Rules or model | Yes |
| `metered` | The listing says some costs are paid by usage | Rules or model | No. Shown as `⚡` |
| `deposit` | Kaucja in zł, one-time and refundable | Rules or model | No. Shown in the tooltip |
| Lease length | Minimum lease in months, or "long-term" | Rule: `src/lease.ts` | No. Shown in the tooltip |
| `price`, `rentField`, coordinates | OLX's own structured data | OLX page state: `src/olx-state.ts` | `price` is the fallback for `rent` |

The monthly total is `rent + (admin if stated) + sum(extras)`. The code computes it in `monthlyTotal` (`src/costs.ts`). The model never adds numbers.

Every amount the model returns must appear in the listing (`amountInText` in `src/costs.ts`, the same check as the "grounded" score). The extension leaves out an amount that does not, and the badge then shows the total as a lower bound (`od …`). If the rent is not in the text, the extension uses the price.

The badge shows the total with these flags:

| Badge | Condition |
|---|---|
| `3 700 zł` | Admin fee known, no usage-based costs |
| `3 700 zł ⚡` | `metered` is true: some utilities are paid by usage and are **not** in the 3 700. Which ones varies: a listing may include water in the admin fee and bill only electricity. Tooltip: "⚡ + media wg zużycia". Utilities the listing puts in a fixed fee (admin, zaliczka, ryczałt) are in the total |
| `od 3 700 zł` (amber) | `admin_status` is `unknown`: the admin fee is **not** in the 3 700. Tooltip total reads "Co najmniej" |
| `od 3 700 zł` (amber) | The model gave an amount the listing does not contain; it is **not** in the 3 700 and the tooltip names it |
| `od 3 700 zł ⚡` (amber) | A lower bound and usage-billed utilities |

## Labeling rules

These rules apply to the teacher, to human labels, and to the scorer. Round every amount to whole złoty (447,23 zł is 447 zł). Count each cost once: listings often repeat the same charge ("media ok 700 zł" and later "opłaty ok. 700 zł, w tym administracja, energia"), and translated sections repeat everything.

### Rent

- Use the base rent the text states. It usually equals the OLX price.
- When the text and the OLX price disagree, use the text. The price field can be stale, and some landlords set it low to appear in cheaper searches.
- When the text gives two different rents (the Polish part says 3 600, the English part and the price say 3 400), use the one that matches the OLX price. Note both.
- When the text's own total adds up only with the OLX price, the rent in the text is a typo: use the price. "Czynsz najmu 1699 zł + 390 zł + 110 zł (łącznie wszystkich opłat 2190 zł)" with price 1 690 gives rent 1 690.
- Ignore discounts for long stays unless they are the only price given.

### Admin fee

- Mark `stated` when the text gives an amount, including approximate ones ("ok. 650 zł").
- Mark `stated` when the text gives one fixed combined sum such as "czynsz + media 900 zł".
- Mark `stated` when a fixed "media" or "opłaty" amount is the only charge besides the rent ("Czynsz: 2250 zł, Media: 700 zł"). This needs a fixed amount: a utility estimate ("Opłaty (prąd, gaz, woda) około 800 zł miesięcznie przy 2 osobach") is not an admin fee, even when the czynsz field repeats it. That gives admin `unknown` and `metered`. The amount goes in `admin`, not in `extras`. When the text also gives a separate admin fee, the media amount is an extra instead.
- Mark `stated` when `rentField` is above 1 zł and nothing in the text contradicts it.
- When the text and `rentField` disagree, use the text. A field of 270 zł with "latem 270 zł, zimą 450 zł" in the text gives 450 zł.
- Mark `none` when the text says there is no fee or that it is included: bezczynszowe, w cenie, wliczony, brak czynszu.
- Mark `unknown` in every other case.
- Treat a `rentField` of 0 or 1 zł as a placeholder, not as "no fee".
- For per-person amounts, use the figure for one person. When the text gives the fee only for a larger household ("900 zł dla 2 osób"), use it as given and note it.
- For a range ("1100–1200 zł"), use the higher figure.
- Treat a `rentField` equal to or above the price as missing: it is a repeated price (1 900 of 1 900) or a typo (80 000 of 2 000). Code drops it before the model sees the listing (`usableRentField`). In 505 listings the highest real field was 73% of the price.
- When the rent includes the fees ("2 700 zł z opłatami", "wraz z opłatami administracyjnymi"):
  - If the all-in amount equals price + `rentField` (3 100 = 2 400 + 700), keep the split: `rent` = price, admin fee stated = `rentField`. Same total, and the user also learns the admin fee.
  - Otherwise put the whole amount in `rent` and mark the admin fee `none`. This also covers "Cena 2600 + opłaty = całość z mediami i internetem 3750 zł": `rent` 3 750, admin `none`. Never compute the fee as a difference (1 150): the extension keeps only amounts that appear in the text.
- Ignore promotions ("1 miesiąc gratis"). The badge shows the regular monthly cost.
- When one listing offers several units at different prices ("Lokal 126, 16 m² – 2 900 zł; Lokal 109, 31 m² – 4 000 zł"), label the unit whose price matches PRICE (usually the cheapest, the one in the title). If none matches, use the first unit listed. Costs stated for all units apply to it.
- When the fee differs by season ("550 zł poza sezonem grzewczym, 700 zł w sezonie"), use the higher figure. Record both in the label note. The higher figure never understates the winter cost.

### Extras

- Count only fixed, mandatory monthly payments: ryczałt, zaliczka na media, fixed heating, a paid internet line, required parking, a waste fee (wywóz śmieci, odpady) given as its own amount ("wywóz śmieci 120 zł"). A waste fee the text lists inside the admin fee ("czynsz (w tym śmieci) 634 zł") is part of the admin fee, not an extra.
- Count a cost the text lists with an amount and does not mark optional ("miejsce postojowe 200 zł" in the cost list). Note it in the label.
- Leave out costs the text marks optional: opcja, opcjonalnie, możliwość, do wynajęcia osobno, dostępne ("dwa dostępne miejsca postojowe po 300 zł"), za dodatkową opłatą.
- Leave out a parking space, garage or storage room offered as an add-on: "DODATKOWO: prawo do wyłącznego korzystania z miejsca postojowego w hali garażowej za cenę 200,00 zł/m-c". Count it only when the text ties it to the flat ("do mieszkania przynależy miejsce parkingowe… 300 zł") or puts it in the price ("3 500 zł + 200 MP").
- Leave out costs the text says are already in the rent: w cenie, wliczone.
- Leave out surcharges that apply only on a condition: a second person, a pet, a longer or shorter stay.
- Leave out estimates of usage-based costs ("prąd ok. 300 zł"). They set `metered` instead.
- Treat a bare utility amount ("prąd: 150 zł") as an estimate of usage, so it sets `metered`. It is an extra only when the text calls it a zaliczka, ryczałt, or stała opłata.
- Count every advance (zaliczka) with a stated monthly amount as an extra, whatever it is for: prąd, media, C.O., ogrzewanie. You pay it every month and settle it later.
- Treat a fixed monthly fee that bundles estimated bills like an advance ("opłaty eksploatacyjne 670 zł z szacowanymi rachunkami za prąd, wodę"). If it already contains the admin fee the text quotes separately (300 zł), the bundled fee is the admin fee: 670, not 670 + 300.
- An "ok." does not turn such a bundle into an estimate: "opłaty dodatkowe (czynsz administracyjny + zaliczki na media): ok. 1 000 zł / miesiąc (rozliczane według zużycia)" is admin stated 1 000, and `metered` is set because it is settled by usage. It beats a smaller czynsz field (850). Only a utility guess with no admin or zaliczka in it ("prąd ok. 300 zł") is an estimate.
- Exception: an advance the text sizes for more than one occupant ("w przypadku zakwaterowania 2 osób") is not your amount. Leave it out and set `metered`.
- Leave out the landlord's own "total monthly cost" estimates. They often include optional items or assume several occupants.
- Leave out a cost the text calls extra but gives no amount for ("internet dodatkowo płatny"). Record it in the label note.

### Usage-based costs

- Set `metered` only when the text says some costs depend on usage: wg zużycia, wg liczników, media dodatkowo.
- Set `metered` when the text excludes a utility from a fixed sum: "wszystkie opłaty oprócz prądu" (or "oprócz światła").
- Set `metered` when a utility is included only up to a cap: "w kwocie czynszu zapłacony prąd do 100 zł poboru (dopłata powyżej tej kwoty)". The cap itself is not an extra.
- Leave it unset when the text says nothing. Do not infer it, even though most tenants pay for electricity.

### Deposit

- Use an explicit amount: "kaucja 3000 zł", "kaucja zwrotna 3200".
- Convert a relative amount to zł: "dwukrotność czynszu" is 2 × `rent`.
- Use the base amount and ignore surcharges for pets or foreigners.
- Leave it empty for a range ("od 2 600 zł"), "do uzgodnienia", or a required deposit with no amount.

### Never in the total

- Kaucja (deposit), prowizja (agency fee), opłata rezerwacyjna (reservation fee), and notary costs are one-time payments.

### Ambiguous listings

- Mark a listing `ambiguous` when a careful reader cannot decide the fixed monthly total. The scorer leaves it out.

## Open decisions

Decide each before the teacher labels the training data, then move it to [Labeling rules](#labeling-rules).

| Case | Example | Suggested rule |
|---|---|---|
| Deposit that depends on lease length | 2 363 zł for 24 months, more for 12 | Use the amount for the longest stated lease. |

## Rule-based facts

Regex rules extract these facts because listings phrase them in a few fixed ways.

| Fact | Rule | Coverage on 579 listings |
|---|---|---|
| Minimum lease length | `leaseTerms` in `src/lease.ts`. The shortest stated minimum wins. "Najem długoterminowy" without a number is "long-term". | 142 found (25%) |
| Najem okazjonalny | Not built. Keywords: "najem okazjonalny", "akt notarialny", "poddanie się egzekucji". | 81 found by keyword (14%) |
| Deposit required, amount not given | Not built. Keywords: "zapytaj o kaucję", "kaucja do uzgodnienia", "wymagana kaucja" with no number after it. Show "Kaucja: do ustalenia" when the model finds no amount. | 26 found by keyword (4%) |
| No agency fee | Not built. Keywords: "bez prowizji", "bez pośredników", "0% prowizji". | 90 found by keyword (16%) |
| Agency fee | Not built. A stated percentage or amount near "prowizja" or "opłata agencyjna", or "zapytaj o … opłatę agencyjną" when undisclosed. OLX's `isBusiness` flag marks agency listings, which usually charge one. | 8 stated (1%), 1 undisclosed |

## Who produces what

| Step | Who | Output | Sees the test set |
|---|---|---|---|
| Test-set drafts | An LLM | Draft labels on the labeling page | Yes, drafts only |
| Test-set second opinion | An LLM | Disagreement flags and deposits | Yes, flags only |
| Test-set labels | A human, confirming or correcting each draft on the labeling page | `testset_labels.json`, the answer key | Yes |
| Training labels | The teacher, chosen by its score on the test set | Labels for about 5 000 listings | No |
| Regex rules, the default | Written by an LLM, tuned on the training labels ([results](fine-tuning-results.md#regex-baseline)) | The short answer, in the page | No |
| Student, optional | Qwen3 1.7B or LFM2.5 1.2B, fine-tuned with LoRA ([results](fine-tuning-results.md)) | The short answer, in the browser on WebGPU | No |

Training labels go through a filter before training. The filter drops an answer when a number it reports does not appear in the listing text.

## Where each rule lives

Update all of these when a rule changes:

- `docs/extraction-spec.md`: this document, the source of truth.
- The training labels (`research/data/train/TASK.md`) and a retrained student: the extension's model learned the rules from them; its prompt (`src/student.ts`) is one sentence and must not change.
- `src/rules.ts`: the regex rules, scored by `research/regex_baseline.py`. Tune them on the training and validation splits only.
- `src/costs.ts`: the grounding check (`toCosts`) and `monthlyTotal`.
- `research/prompts.py` and its port `research/browser-bench/teacher-prompt.ts`: the full teacher prompt for evals and drafts.
- `research/browser-bench/simple.mjs`: the short-answer prompt, examples, and schema.
- `research/label_template.html`: the hints on the labeling page.
- `src/lease.ts`: the lease-length rule.

The extension caches each model answer under a hash of the listing text, price, fee field, model with its commit on Hugging Face, and prompt (`src/cache.ts`). When the weights change (a new `commit` in `src/student.ts`), the user has to download them again. The model then reads each listing again the next time it is shown.

## Status

| Item | State |
|---|---|
| `rent`, `admin`, `extras`, `metered`, `deposit` in the extension | Shipped: by the regex rules, or by the fine-tuned student once downloaded |
| Lease length | Shipped in the tooltip |
| Najem okazjonalny | Measured, not built |
| Student model | Trained; LFM2.5 1.2B and Qwen3 1.7B can be downloaded on the options page |
| Trim translated sections before the model | Later, only if the browser model is too slow. 12% of listings repeat the text in English, 2% in Ukrainian or Russian, and 1 of 579 in German. Plan: `chrome.i18n.detectLanguage` per paragraph, keep Polish, and fall back to the full text when the trimmed text loses the price. |
