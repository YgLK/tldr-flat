import { plural } from "./badge.ts";

/** What a listing says about lease length. Read by rule, not by the model: the phrasing is regular. */
export type Lease = { kind: "min"; months: number } | { kind: "long-term" };

const WORD_NUMBERS: Record<string, number> = {
  jeden: 1, jednego: 1, dwa: 2, dwóch: 2, dwu: 2, trzy: 3, trzech: 3, sześć: 6, sześciu: 6, dwanaście: 12, dwunastu: 12,
};
// A range ("4–9 miesięcy") keeps its lower bound: that is the shortest lease on offer.
const QTY = String.raw`(\d{1,2}|pół|jeden|jednego|dwa|dwóch|dwu|trzy|trzech|sześć|sześciu|dwanaście|dwunastu)?(?:\s*[-–]\s*\d{1,2})?\s*-?\s*(miesi\p{L}*|mies\.?|m-c\p{L}*|msc|mc\b|rok\p{L}*|lat\p{L}*)`;

// "minimum 12 miesięcy", "co najmniej na 1 rok", "najem od 6 msc", "elastyczny pobyt już od 3 miesięcy", "okres najmu: 12 miesięcy"
const MINIMUM = new RegExp(
  String.raw`(?:\bmin\.?|minimum|minimaln\p{L}*\s+okres\p{L}*\s+najmu\s*:?|co\s+najmniej|nie\s+krócej\s+niż|(?:najem|pobyt|wynajem)\s+(?:już\s+)?od|okres\p{L}*\s+najmu\s*(?:to|:|-|wynosi)?\s*(?:min\.?)?)\s*(?:na\s+)?` + QTY,
  "giu",
);
// "umowa na rok", "umowa najmu zawierana na 12 miesięcy": only used when no explicit minimum is stated
const CONTRACT = new RegExp(String.raw`umow\p{L}*\s+(?:najmu\s+)?(?:zawierana\s+)?na\s+(?:okres\s+)?(?:min\.?\s*)?` + QTY, "giu");
const LONG_TERM = /najem\s+długoterminow/iu;

function months(qty: string | undefined, unit: string): number | null {
  const u = unit.toLowerCase();
  const perUnit = u.startsWith("rok") || u.startsWith("lat") ? 12 : 1;
  if (qty?.toLowerCase() === "pół") return perUnit === 12 ? 6 : null;
  const n = qty === undefined ? 1 : /^\d+$/.test(qty) ? Number(qty) : WORD_NUMBERS[qty.toLowerCase()];
  if (n === undefined) return null;
  const m = n * perUnit;
  return m >= 1 && m <= 60 ? m : null;
}

function shortest(re: RegExp, text: string): number | null {
  const found = [...text.matchAll(re)].map((m) => (m[2] ? months(m[1], m[2]) : null)).filter((m): m is number => m !== null);
  return found.length ? Math.min(...found) : null;
}

/** The shortest stated minimum wins: it's the commitment a renter can actually get. */
export function leaseTerms(text: string): Lease | null {
  const t = text.replace(/\s+/g, " ");
  const min = shortest(MINIMUM, t) ?? shortest(CONTRACT, t);
  if (min !== null) return { kind: "min", months: min };
  return LONG_TERM.test(t) ? { kind: "long-term" } : null;
}

export function describeLease(l: Lease | null): string | null {
  if (!l) return null;
  if (l.kind === "long-term") return "📅 Najem długoterminowy";
  return `📅 Min. ${l.months} ${plural(l.months, "miesiąc", "miesiące", "miesięcy")}`;
}
