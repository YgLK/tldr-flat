# What the badge and tooltip show

Each listing card gets a badge under the price. Hovering over it opens a tooltip with the breakdown. The examples below come from running the extension's own code on short listing texts and model answers: `toCosts` in `src/costs.ts`, `describeCosts` in `src/badge.ts` and `leaseTerms` in `src/lease.ts`. The rules' answers go through the same code. The tooltip is shown here as text. In the browser the amounts are aligned right, headings are small grey capitals and warnings are yellow.

## The badge

| Badge | Colour | Meaning |
|---|---|---|
| `3 350 zł` | green | Full fixed monthly cost: rent + admin fee + fixed extras |
| `3 350 zł ⚡` | green | As above, plus utilities billed by usage that are not in the total |
| `od 2 700 zł` | amber | A lower bound: the admin fee is not stated, or an amount the model gave is not in the listing and was left out |
| `3 350 zł …` | grey | A model is switched on and has not answered yet. The amount is what the rules found |

If the model fails, the rules' badge gets its usual colour back, and the tooltip says why the model did not answer.

## Tooltip lines

| Line | When it appears |
|---|---|
| `Najem` | Always. The rent from the description, or the OLX price when the description gives no other rent |
| `Czynsz admin.` | Always. An amount, `brak lub wliczony` (no admin fee, or it is in the rent) or `nie podano` in yellow (not stated) |
| `Stała opłata` | Once for each fixed monthly extra: ryczałt, zaliczka, a separate waste fee, internet, parking tied to the flat |
| `Razem` / `Co najmniej` | The total. `Co najmniej` when the badge says `od` |
| `Wstępny wynik z reguł. Model jeszcze liczy…` | First line of a grey badge's tooltip |
| `Wynik z reguł, bo model nie odpowiedział: …` | The model failed. The reason follows |
| `Pominięto … (brak w ogłoszeniu)` | The model gave an amount the listing does not contain. It is not in the total |
| `⚡ + media wg zużycia` | Some utilities are billed by usage |
| `JEDNORAZOWO` / `Kaucja` | The listing states a deposit |
| `UMOWA` / `📅 …` | The listing states a minimum lease, or calls it long-term |

Hold **Alt** while hovering to also see where each amount came from: `cena z ogłoszenia` (the OLX price), `pole „Czynsz (dodatkowo)”` (OLX's fee field), or a short quote from the description.

## Examples

### Everything stated

> Czynsz najmu 2700 zł + czynsz administracyjny 650 zł. Kaucja 2700 zł. Umowa na minimum 12 miesięcy.

Badge: `3 350 zł` (green)

```
CO MIESIĄC
Najem                     2 700 zł
Czynsz admin.               650 zł
──────────────────────────────────
Razem                     3 350 zł

JEDNORAZOWO
Kaucja                    2 700 zł

UMOWA
📅 Min. 12 miesięcy
```

### Utilities billed by usage

> Odstępne 2700 zł, czynsz administracyjny 650 zł, prąd według zużycia.

Badge: `3 350 zł ⚡` (green). Electricity is not in the 3 350 zł.

```
CO MIESIĄC
Najem                     2 700 zł
Czynsz admin.               650 zł
──────────────────────────────────
Razem                     3 350 zł
⚡ + media wg zużycia
```

### A fixed extra

> Czynsz najmu 2700 zł + opłaty administracyjne 480 zł + wywóz śmieci 120 zł. Prąd i gaz według zużycia. Kaucja 2700 zł.

Badge: `3 300 zł ⚡` (green). "Opłaty administracyjne" is the admin fee. The waste fee is a separate fixed amount, so it is an extra.

```
CO MIESIĄC
Najem                     2 700 zł
Czynsz admin.               480 zł
Stała opłata                120 zł
──────────────────────────────────
Razem                     3 300 zł
⚡ + media wg zużycia

JEDNORAZOWO
Kaucja                    2 700 zł
```

### No admin fee

> Mieszkanie bezczynszowe, wszystkie opłaty w cenie najmu. Najem długoterminowy.

Badge: `2 300 zł` (green)

```
CO MIESIĄC
Najem                     2 300 zł
Czynsz admin.    brak lub wliczony
──────────────────────────────────
Razem                     2 300 zł

UMOWA
📅 Najem długoterminowy
```

### Admin fee not stated

> Ładne mieszkanie, 2 pokoje. Do czynszu dochodzą opłaty do spółdzielni oraz prąd.

Badge: `od 2 700 zł ⚡` (amber). There is an admin fee, but the listing gives no amount, so the real cost is higher than 2 700 zł.

```
CO MIESIĄC
Najem                     2 700 zł
Czynsz admin.           nie podano
──────────────────────────────────
Co najmniej               2 700 zł
⚡ + media wg zużycia
```

### An amount the listing does not contain

The same listing as in "A fixed extra", but the model added 480 + 120 and answered with an admin fee of 600 zł. The model is not supposed to add amounts up. 600 does not appear in the listing, so the code drops it ([decision 18](decisions.md#18-grounding-guard-in-the-extension)) and the admin fee falls back to "not stated".

Badge: `od 2 700 zł ⚡` (amber)

```
CO MIESIĄC
Najem                     2 700 zł
Czynsz admin.           nie podano
──────────────────────────────────
Co najmniej               2 700 zł
Pominięto 600 zł (brak w ogłoszeniu)
⚡ + media wg zużycia

JEDNORAZOWO
Kaucja                    2 700 zł
```
