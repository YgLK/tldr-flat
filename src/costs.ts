import { FIELD_QUOTE, PRICE_QUOTE, type Amount, type Costs, type Listing } from "./domain.ts";
import { userMessage } from "./student.ts";

const digitsOnly = (s: string) => s.replace(/[\s  .,]/g, "");

/**
 * Whether the listing contains an amount (amount_found in build_dataset.py, the check behind the
 * "grounded" score). `multipleOf` also accepts multiples of it, for a deposit of N rents.
 */
export function amountInText(v: number, l: Listing, multipleOf = 0): boolean {
  if (v === Math.round(l.price) || (l.rentField !== null && v === Math.round(l.rentField))) return true;
  const flat = digitsOnly(userMessage(l));
  return flat.includes(String(v)) || flat.includes(String(v - 1)) || (multipleOf > 0 && v % multipleOf === 0);
}

const SEP = "[\\s\\u00a0\\u202f.]?";

/** Matches 1500 as "1500", "1 500" or "1.500", not inside another number. */
function amountRe(v: number): RegExp {
  const s = String(v);
  const head = s.length % 3 || 3;
  const groups = [s.slice(0, head)];
  for (let i = head; i < s.length; i += 3) groups.push(s.slice(i, i + 3));
  return new RegExp(`(?<!\\d[\\s\\u00a0\\u202f.,]?)${groups.join(SEP)}(?!\\d|[\\s\\u00a0\\u202f.]\\d{3}(?!\\d))`);
}

/** A short piece of the listing around the first mention of the amount, for the tooltip. */
export function snippet(v: number, l: Listing, width = 45): string {
  for (const text of [l.description, l.title]) {
    const m = amountRe(v).exec(text);
    if (!m) continue;
    let from = Math.max(0, m.index - width);
    let to = Math.min(text.length, m.index + m[0].length + width);
    if (from > 0) from = text.indexOf(" ", from) + 1 || from;
    const space = text.lastIndexOf(" ", to);
    if (to < text.length && space > m.index + m[0].length) to = space;
    return `${from > 0 ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
  }
  return "";
}

function quoteFor(v: number, l: Listing): string {
  return snippet(v, l) || (v === Math.round(l.price) ? PRICE_QUOTE : l.rentField !== null && v === Math.round(l.rentField) ? FIELD_QUOTE : "");
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const int = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.round(x) : null);

/**
 * Turns the answer of the rules or a model (untrusted JSON) into Costs. An amount that is not in the listing is
 * left out of the total and listed in `unverified`. A rent that is not in the text falls back to the price, and an
 * admin fee that is not falls back to unknown (the badge says "od").
 */
export function toCosts(raw: unknown, l: Listing): Costs {
  if (!isObj(raw)) throw new Error("odpowiedź modelu nie jest obiektem JSON");
  const unverified: number[] = [];
  const amount = (v: number): Amount => ({ pln: v, quote: quoteFor(v, l) });

  const rent = int(raw.rent);
  let base: Amount = { pln: Math.round(l.price), quote: PRICE_QUOTE };
  if (rent !== null && rent !== base.pln) {
    if (amountInText(rent, l)) base = amount(rent);
    else unverified.push(rent);
  }

  let admin: Costs["admin"] = { kind: "unknown" };
  const adminPln = int(raw.admin);
  if (raw.admin_status === "none") admin = { kind: "none" };
  else if (raw.admin_status === "stated" && adminPln !== null) {
    if (amountInText(adminPln, l)) admin = { kind: "stated", amount: amount(adminPln) };
    else unverified.push(adminPln);
  }

  const fixedExtras = (Array.isArray(raw.extras) ? raw.extras : []).flatMap((x) => {
    const v = int(x);
    if (v === null || v === 0) return [];
    if (amountInText(v, l)) return [amount(v)];
    unverified.push(v);
    return [];
  });

  const dep = int(raw.deposit);
  const deposit = dep !== null && dep > 0 && amountInText(dep, l, base.pln) ? amount(dep) : null;

  return { base, admin, fixedExtras, metered: raw.metered === true, deposit, unverified };
}

export function monthlyTotal(c: Costs): { fixed: number; adminUnknown: boolean; hasMetered: boolean; hasUnverified: boolean } {
  const fixed =
    c.base.pln +
    (c.admin.kind === "stated" ? c.admin.amount.pln : 0) +
    c.fixedExtras.reduce((s, e) => s + e.pln, 0);
  return {
    fixed: Math.round(fixed),
    adminUnknown: c.admin.kind === "unknown",
    hasMetered: c.metered,
    hasUnverified: c.unverified.length > 0,
  };
}
