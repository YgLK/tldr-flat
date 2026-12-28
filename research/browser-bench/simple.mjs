// The "simple" extraction task shared by every runtime bench (WebLLM in run.mjs, Ollama in ollama.mjs):
// short prompt, two worked examples, a flat answer without quotes, schema-constrained JSON, 20 hand labels.
import { readFileSync } from "node:fs";
import { parseListings } from "../../src/olx-state.ts";
import { parseModelJson } from "../../src/student.ts";

const data = new URL("../data/", import.meta.url).pathname;

// Index in research/data/ads.json -> [acceptable fixed monthly totals, admin status]. Same labels as research/eval.py.
export const SIMPLE_LABELS = {
  4: [[3440], "none"], 15: [[2300], "none"], 24: [[3950], "stated"], 27: [[4100], "stated"], 33: [[1600], "none"], 34: [[2099, 2100], "none"],
  36: [[2500], "none"], 40: [[2635, 3000, 3035], "any"], 41: [[2500], "any"], 46: [[3750], "stated"], 47: [[1499, 1500], "none"], 49: [[2300], "none"],
  0: [[2880, 3080], "stated"], 6: [[1660], "stated"], 11: [[1999, 2199], "stated"], 17: [[3278, 3333], "stated"], 22: [[2070], "stated"],
  29: [[4130], "stated"], 37: [[3200], "stated"], 44: [[3500], "stated"],
};

/** Labeled listings, parsed with the extension's own parser. */
export function pickListings(labels) {
  const ads = JSON.parse(readFileSync(data + "ads.json", "utf8"));
  const byId = Object.fromEntries(parseListings(readFileSync(data + "page.html", "utf8")).map((l) => [l.id, l]));
  return Object.entries(labels).map(([i, [acc, kind]]) => ({ listing: byId[String(ads[i].id)], acc, kind }));
}

export const SIMPLE_SYSTEM = `Read a Polish flat rental listing and return JSON with the monthly costs:
rent = base rent paid to the owner (odstępne, czynsz najmu, cena). If the description states a different rent than PRICE, use the description. If the description itself gives two different rents (e.g. Polish and English parts disagree), use the one equal to PRICE. If the text's own total adds up only with PRICE ("1699 + 390 + 110, łącznie 2190" with PRICE 1690), the text rent is a typo: use PRICE. A utility estimate ("prąd, gaz, woda około 800 zł przy 2 osobach") is never the admin fee, even if the czynsz field repeats it.
admin_status = "stated" if an admin fee (czynsz administracyjny, opłaty administracyjne, czynsz + media as one fixed sum) is given, "none" if the text says there is none or it is included (bezczynszowe, w cenie, brak czynszu), else "unknown".
admin = that admin fee in zł, 0 if none or unknown. A fixed "media"/"opłaty" sum that is the only charge besides rent is the admin fee. If it differs by season, use the higher figure. The field "czynsz (dodatkowo)" of 0 or 1 is a placeholder; trust the description. A field equal to or above PRICE is a repeated price or a typo; ignore it.
extras = sum of other fixed monthly payments (ryczałt, zaliczka na media, internet, required parking, wywóz śmieci given as its own amount), 0 if none. Not optional costs (opcja, możliwość, dostępne, za dodatkową opłatą, parking offered as an add-on) and not surcharges for a second person or a pet.
metered = true if some costs are paid by usage (prąd/woda wg zużycia, wg liczników), or a utility is excluded from a fixed sum ("oprócz prądu"), or included only up to a cap ("prąd do 100 zł, dopłata powyżej"). Every advance (zaliczka) with a stated monthly amount is an extra; only one sized for more than one occupant is metered. A fixed fee bundling estimated bills counts like an advance; if it contains the quoted admin fee, use only the bundled fee. "ok." on admin + zaliczki is still the fee, not an estimate.
All amounts are whole złoty, rounded to the nearest (447,23 -> 447).
Costs listed with an amount and not marked optional count. A bare "prąd: 150 zł" is metered unless it is a zaliczka/ryczałt. Fee ranges: higher figure. An admin fee given only for a larger household: use it as given. Rent "z opłatami": if it equals PRICE + the czynsz field, rent = PRICE and admin = the field; otherwise the whole amount is rent, admin_status "none". Ignore promotions ("1 miesiąc gratis"). Several units at different prices: use the one matching PRICE.
Count each cost once, even if the listing repeats it.
Ignore kaucja and prowizja.`;

export const SHOTS = [
  { role: "user", content: "TITLE: Kawalerka Podgórze\nPRICE: 2100 zł\nFIELD czynsz (dodatkowo): 1\nDESCRIPTION:\nWynajmę kawalerkę 28 m2. Cena najmu 2100 zł + czynsz administracyjny 450 zł + internet 50 zł. Prąd wg licznika. Kaucja 2100 zł." },
  { role: "assistant", content: '{"rent":2100,"admin_status":"stated","admin":450,"extras":50,"metered":true}' },
  { role: "user", content: "TITLE: 2 pokoje bezczynszowe Nowa Huta\nPRICE: 2400 zł\nFIELD czynsz (dodatkowo): null\nDESCRIPTION:\nMieszkanie bezczynszowe, opłaty administracyjne są w cenie najmu. Ryczałt za ogrzewanie 200 zł miesięcznie. Media według zużycia ok. 300 zł. Kaucja 2400 zł." },
  { role: "assistant", content: '{"rent":2400,"admin_status":"none","admin":0,"extras":200,"metered":true}' },
];

export const SCHEMA = {
  type: "object",
  properties: {
    rent: { type: "integer" },
    admin_status: { type: "string", enum: ["stated", "none", "unknown"] },
    admin: { type: "integer" },
    extras: { type: "integer" },
    metered: { type: "boolean" },
  },
  required: ["rent", "admin_status", "admin", "extras", "metered"],
};

/** Scores one simple answer: { ok, kindOk, total } or throws on invalid JSON. */
export function scoreSimple(content, want) {
  const j = parseModelJson(content.replace(/<think>[\s\S]*?<\/think>/, ""));
  const total = j.rent + (j.admin_status === "stated" ? j.admin : 0) + j.extras;
  return { ok: want.acc.includes(total), kindOk: want.kind === "any" || j.admin_status === want.kind, total };
}
