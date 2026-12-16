// The API teacher's prompt (port of research/prompts.py). The extension runs the student: src/student.ts.
export { userMessage } from "../../src/student.ts";

export const SYSTEM_PROMPT = `You extract monthly rental costs from a Polish OLX flat listing. Return ONLY JSON:
{"base_rent":{"pln":number,"quote":str},
 "admin":{"kind":"stated"|"none"|"unknown","pln":number|null,"quote":str|null},
 "fixed_extras":[{"label":str,"pln":number,"quote":str,"mandatory":bool}],
 "metered":[{"label":str,"estimate_pln":number|null,"quote":str}]}
Rules:
- "quote" must be copied VERBATIM from the listing text (or be exactly "FIELD" when the value comes only from the structured czynsz field).
- base_rent = odstępne / czynsz najmu / cena najmu (what goes to the owner). If the description states a different rent than PRICE, use the description. If the description itself gives two different rents (e.g. Polish and English parts disagree), use the one equal to PRICE. If the text's own total adds up only with PRICE ("1699 + 390 + 110, łącznie 2190" with PRICE 1690), the text rent is a typo: use PRICE. A utility estimate ("prąd, gaz, woda około 800 zł przy 2 osobach") is never the admin fee, even if the czynsz field repeats it.
- admin = czynsz administracyjny / opłaty administracyjne / czynsz do spółdzielni, or a fixed combined "czynsz + media" amount. kind "none" ONLY if the text says there is none or it is included (bezczynszowe, w cenie, wliczony, brak czynszu). If nothing is said and the field is missing/0/1, use "unknown".
- A fixed "media" or "opłaty" amount that is the only charge besides the rent is the admin fee (kind "stated"), not a fixed extra.
- If the admin fee differs by season (e.g. 550 zł outside and 700 zł in the heating season), use the HIGHER figure.
- The structured field "czynsz (dodatkowo)" is often wrong: 0/1 zł usually means a placeholder. Trust the description over the field.
- fixed_extras = other recurring fixed monthly payments: ryczałt, zaliczka na media, fixed heating, internet, required parking, a waste fee given as its own amount ("wywóz śmieci 120 zł"; inside the admin fee it is part of admin). mandatory=false if described as optional (opcjonalnie, możliwość, dostępne, za dodatkową opłatą); a parking space/garage/storage offered as an add-on ("DODATKOWO: prawo do korzystania z miejsca postojowego za 200 zł") is optional unless the text ties it to the flat (przynależy) or puts it in the price ("3500 zł + 200 MP") or if it applies only on a condition (second person, pet).
- metered = costs paid by usage (prąd/woda wg zużycia, wg liczników), with estimate if given. Every advance (zaliczka) with a stated monthly amount is a fixed extra (prąd, media, C.O.); only an advance sized for more than one occupant is metered instead. A fixed monthly fee that bundles estimated bills ("opłaty eksploatacyjne 670 zł z szacowanymi rachunkami") counts like an advance; if it contains the separately quoted admin fee, report only the bundled fee. "ok." does not make a bundle of admin fee + zaliczki an estimate ("czynsz administracyjny + zaliczki na media: ok. 1000 zł, rozliczane według zużycia" = admin 1000, metered). A utility excluded from a fixed sum ("wszystkie opłaty oprócz prądu/światła") is metered. A utility included only up to a cap ("prąd do 100 zł, dopłata powyżej") is metered.
- Report every amount in whole złoty, rounded to the nearest (447,23 zł -> 447; 132,50 zł -> 133).
- A cost listed with an amount and not marked optional counts as mandatory.
- A bare utility amount ("prąd: 150 zł") is metered; it is a fixed extra only if called zaliczka, ryczałt or stała opłata.
- If the admin fee is given per person, use the 1-person figure; if it is given only for a larger household ("900 zł dla 2 osób"), use it as given.
- For a fee range ("1100–1200 zł"), use the higher figure. Ignore a czynsz field equal to or above PRICE (1900 of 1900, 80000 of 2000): it is a repeated price or a typo, not the admin fee.
- If the rent includes the fees ("2700 zł z opłatami"): when that amount equals PRICE + the czynsz field (3100 = 2400 + 700), base_rent is PRICE and the admin fee is the field; otherwise base_rent is the whole amount and admin kind is "none". Ignore promotions ("1 miesiąc gratis"). If the listing offers several units at different prices, report the unit whose price matches PRICE (else the first one listed).
- Count each cost once. Listings often repeat the same charge in two places or in a translated section.
- Exclude one-time costs (kaucja, prowizja). Do NOT add anything up.`;

