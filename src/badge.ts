import { monthlyTotal } from "./costs.ts";
import { FIELD_QUOTE, PRICE_QUOTE, type Amount, type Costs, type Listing } from "./domain.ts";

/** 1380 -> "1 380" (narrow no-break space; Intl pl-PL skips grouping for 4 digits). */
export function formatInt(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Polish noun form for a count: 1 ogłoszenie, 2–4 ogłoszenia, 5+ ogłoszeń (12–14 too). */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? few : many;
}

/** 3950 -> "3 950 zł" (no-break spaces; Intl pl-PL skips grouping for 4 digits). */
export function formatPln(n: number): string {
  return `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} zł`;
}

/** One line of the tooltip. A `total` row gets a rule above it; `warn` marks what is missing or not counted. */
export type TipLine =
  | { kind: "heading"; text: string }
  | { kind: "row"; label: string; value: string; warn?: boolean; total?: boolean; source?: string }
  | { kind: "note"; text: string; warn?: boolean };

/** `partial`: something is left out, so the total is a lower bound and the badge says "od". */
export type Tone = "ok" | "partial";

/** The tooltip as plain text, for the badge's aria-label. */
export function tipText(lines: TipLine[]): string {
  return lines
    .map((l) => (l.kind === "row" ? `${l.label}: ${l.value}` : l.text))
    .join("\n");
}

export function describeCosts(c: Costs): { text: string; tone: Tone; tip: TipLine[] } {
  const { fixed, adminUnknown, hasMetered, hasUnverified } = monthlyTotal(c);
  const partial = adminUnknown || hasUnverified;
  const text = (partial ? "od " : "") + formatPln(fixed) + (hasMetered ? " ⚡" : "");

  const source = (q: string) =>
    q === PRICE_QUOTE ? "cena z ogłoszenia" : q === FIELD_QUOTE ? "pole „Czynsz (dodatkowo)”" : q ? `„${q}”` : undefined;
  const row = (label: string, a: Amount): TipLine => ({ kind: "row", label, value: formatPln(a.pln), source: source(a.quote) });

  const tip: TipLine[] = [{ kind: "heading", text: "Co miesiąc" }, row("Najem", c.base)];
  if (c.admin.kind === "stated") tip.push(row("Czynsz admin.", c.admin.amount));
  else if (c.admin.kind === "none") tip.push({ kind: "row", label: "Czynsz admin.", value: "brak lub wliczony" });
  else tip.push({ kind: "row", label: "Czynsz admin.", value: "nie podano", warn: true });
  for (const e of c.fixedExtras) tip.push(row("Stała opłata", e));
  tip.push({ kind: "row", label: partial ? "Co najmniej" : "Razem", value: formatPln(fixed), total: true });
  if (hasUnverified)
    tip.push({ kind: "note", text: `Pominięto ${c.unverified.map(formatPln).join(", ")} (brak w ogłoszeniu)`, warn: true });
  if (hasMetered) tip.push({ kind: "note", text: "⚡ + media wg zużycia", warn: true });
  if (c.deposit) tip.push({ kind: "heading", text: "Jednorazowo" }, row("Kaucja", c.deposit));
  return { text, tone: partial ? "partial" : "ok", tip };
}

/** What OLX itself states: price plus the fee field, ignoring 0/1 zł placeholders. A lower bound on the real cost. */
export function knownTotal(l: Listing): number {
  return l.price + (l.rentField !== null && l.rentField > 1 ? l.rentField : 0);
}

/** Over budget only when the best-known total already exceeds the limit; totals only grow as more costs are found. */
export function isOverBudget(total: number, max: number | null): boolean {
  return max !== null && total > max;
}

/** Shown while the model works: what the rules found, in grey and marked as not final. */
export function describePending(c: Costs): { text: string; tip: TipLine[] } {
  const d = describeCosts(c);
  return { text: `${d.text.replace(" ⚡", "")} …`, tip: [{ kind: "note", text: "Wstępny wynik z reguł. Model jeszcze liczy…" }, ...d.tip] };
}

/** Shown when the model failed: the rules' result stands, and the tooltip says why. */
export function describeFallback(c: Costs, error: string): { text: string; tone: Tone; tip: TipLine[] } {
  const d = describeCosts(c);
  return { ...d, tip: [...d.tip, { kind: "note", text: `Wynik z reguł, bo model nie odpowiedział: ${error}`, warn: true }] };
}
