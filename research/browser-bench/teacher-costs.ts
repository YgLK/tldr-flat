// The answer format of the API teacher (verbatim quotes per item), kept for the research benches.
// The extension itself runs the trained student: see src/student.ts.
import type { Listing } from "../../src/domain.ts";

const FIELD_QUOTE = "FIELD";
const PRICE_QUOTE = "PRICE";
type Amount = { pln: number; quote: string };
type Fee = { kind: "stated"; amount: Amount } | { kind: "none"; quote: string } | { kind: "unknown" };
export type TeacherCosts = {
  base: Amount;
  admin: Fee;
  fixedExtras: (Amount & { label: string })[];
  metered: { label: string; estimatePln: number | null; quote: string }[];
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The text a quote may be copied from. */
export function quoteSource(l: Listing): string {
  return norm(`${l.title} PRICE: ${l.price} zł ${l.description}`);
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
/** Amounts are whole złoty: round each one here so totals match per-item rounded labels (447.23 + 132.37 -> 579, not 580). */
const pln = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.round(x) : null);

/** A quote holds if it is verbatim in the listing, or a sentinel backed by the structured value. */
function quoteHolds(quote: unknown, amountPln: number | null, l: Listing, source: string): quote is string {
  if (typeof quote !== "string" || quote.trim() === "") return false;
  if (quote === FIELD_QUOTE) return l.rentField !== null && amountPln === Math.round(l.rentField);
  if (quote === PRICE_QUOTE) return amountPln === Math.round(l.price);
  return source.includes(norm(quote));
}

function amount(raw: unknown, l: Listing, source: string): Amount | null {
  if (!isObj(raw)) return null;
  const p = pln(raw.pln);
  return p !== null && quoteHolds(raw.quote, p, l, source) ? { pln: p, quote: raw.quote as string } : null;
}

function admin(raw: unknown, l: Listing, source: string): Fee {
  if (!isObj(raw)) return { kind: "unknown" };
  if (raw.kind === "stated") {
    const a = amount(raw, l, source);
    return a ? { kind: "stated", amount: a } : { kind: "unknown" };
  }
  if (raw.kind === "none" && quoteHolds(raw.quote, null, l, source)) {
    return { kind: "none", quote: raw.quote };
  }
  return { kind: "unknown" };
}

/**
 * Boundary: turns the model's JSON (snake_case, untrusted) into Costs.
 * Anything not backed by a verbatim quote is dropped. If the base rent cannot be
 * validated it falls back to the listing price. Optional extras (mandatory=false)
 * are excluded.
 */
export function parseCosts(raw: unknown, l: Listing): TeacherCosts {
  if (!isObj(raw)) throw new Error("odpowiedź modelu nie jest obiektem JSON");
  const source = quoteSource(l);
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

  const fixedExtras = list(raw.fixed_extras).flatMap((e) => {
    if (!isObj(e) || e.mandatory !== true || typeof e.label !== "string") return [];
    const a = amount(e, l, source);
    return a ? [{ ...a, label: e.label }] : [];
  });
  const metered = list(raw.metered).flatMap((e) => {
    if (!isObj(e) || typeof e.label !== "string" || !quoteHolds(e.quote, null, l, source)) return [];
    return [{ label: e.label, estimatePln: pln(e.estimate_pln), quote: e.quote }];
  });

  return {
    base: amount(raw.base_rent, l, source) ?? { pln: l.price, quote: PRICE_QUOTE },
    admin: admin(raw.admin, l, source),
    fixedExtras,
    metered,
  };
}

export function monthlyTotal(c: TeacherCosts): { fixed: number; adminUnknown: boolean; hasMetered: boolean } {
  const fixed =
    c.base.pln +
    (c.admin.kind === "stated" ? c.admin.amount.pln : 0) +
    c.fixedExtras.reduce((s, e) => s + e.pln, 0);
  return { fixed: Math.round(fixed), adminUnknown: c.admin.kind === "unknown", hasMetered: c.metered.length > 0 };
}

export { parseModelJson } from "../../src/student.ts";
