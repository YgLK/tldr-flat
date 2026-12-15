import type { Listing } from "./domain.ts";

export const SYSTEM_PROMPT = `You extract monthly rental costs from a Polish OLX flat listing. Return ONLY JSON:
{"base_rent":{"pln":number,"quote":str},
 "admin":{"kind":"stated"|"none"|"unknown","pln":number|null,"quote":str|null},
 "fixed_extras":[{"label":str,"pln":number,"quote":str,"mandatory":bool}],
 "metered":[{"label":str,"estimate_pln":number|null,"quote":str}]}
Rules:
- "quote" must be copied VERBATIM from the listing text (or be exactly "FIELD" when the value comes only from the structured czynsz field).
- base_rent = odstępne / czynsz najmu / cena najmu (what goes to the owner). If the description states a different rent than PRICE, use the description.
- admin = czynsz administracyjny / opłaty administracyjne / czynsz do spółdzielni, or a fixed combined "czynsz + media" amount. kind "none" ONLY if the text says there is none or it is included (bezczynszowe, w cenie, wliczony, brak czynszu). If nothing is said and the field is missing/0/1, use "unknown".
- A fixed "media" or "opłaty" amount that is the only charge besides the rent is the admin fee (kind "stated"), not a fixed extra.
- If the admin fee differs by season (e.g. 550 zł outside and 700 zł in the heating season), use the HIGHER figure.
- The structured field "czynsz (dodatkowo)" is often wrong: 0/1 zł usually means a placeholder. Trust the description over the field.
- fixed_extras = other recurring fixed monthly payments: ryczałt, zaliczka na media, fixed heating, internet, required parking. mandatory=false if described as optional (opcjonalnie, możliwość) or if it applies only on a condition (second person, pet).
- metered = costs paid by usage (prąd/woda wg zużycia, wg liczników), with estimate if given. Advances (zaliczki) for water, hot water or electricity that are settled by usage or sized by occupants are metered; a heating advance (zaliczka na C.O.) is a fixed extra. A utility excluded from a fixed sum ("wszystkie opłaty oprócz prądu/światła") is metered.
- Report every amount in whole złoty, rounded to the nearest (447,23 zł -> 447; 132,50 zł -> 133).
- Count each cost once. Listings often repeat the same charge in two places or in a translated section.
- Exclude one-time costs (kaucja, prowizja). Do NOT add anything up.`;

export function userMessage(l: Listing): string {
  return `TITLE: ${l.title}\nPRICE: ${l.price} zł\nFIELD czynsz (dodatkowo): ${l.rentField}\nDESCRIPTION:\n${l.description}`;
}
