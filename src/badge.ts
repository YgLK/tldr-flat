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

export function describeCosts(c: Costs): { text: string; tooltip: string } {
  const { fixed, adminUnknown, hasMetered, hasUnverified } = monthlyTotal(c);
  const text = formatPln(fixed) + (adminUnknown || hasUnverified ? " +?" : "") + (hasMetered ? " ⚡" : "");
  const flags = [
    adminUnknown && "+? czynsz administracyjny nie podany",
    hasUnverified && `+? pominięto kwoty, których nie ma w ogłoszeniu: ${c.unverified.map(formatPln).join(", ")}`,
    hasMetered && "⚡ nie wliczono: media płatne wg zużycia",
  ].filter((f): f is string => typeof f === "string");

  const src = (q: string) =>
    q === PRICE_QUOTE ? " (cena z ogłoszenia)" : q === FIELD_QUOTE ? " (pole „Czynsz (dodatkowo)”)" : q ? ` („${q}”)` : "";
  const line = (label: string, a: Amount) => `${label}: ${formatPln(a.pln)}${src(a.quote)}`;

  const lines = [...flags, ...(flags.length ? [""] : []), line("Czynsz najmu", c.base)];
  if (c.admin.kind === "stated") lines.push(line("Czynsz administracyjny", c.admin.amount));
  else if (c.admin.kind === "none") lines.push("Czynsz administracyjny: brak lub wliczony");
  else lines.push("Czynsz administracyjny: nie podano");
  for (const e of c.fixedExtras) lines.push(line("Stała opłata", e));
  lines.push(`Razem stałe: ${formatPln(fixed)}`);
  if (c.deposit) lines.push("", line("Kaucja (jednorazowo)", c.deposit));
  return { text, tooltip: lines.join("\n") };
}

/** What OLX itself states: price plus the fee field, ignoring 0/1 zł placeholders. A lower bound on the real cost. */
export function knownTotal(l: Listing): number {
  return l.price + (l.rentField !== null && l.rentField > 1 ? l.rentField : 0);
}

/** Over budget only when the best-known total already exceeds the limit; totals only grow as more costs are found. */
export function isOverBudget(total: number, max: number | null): boolean {
  return max !== null && total > max;
}

/** Shown before the model answers: what OLX itself says. */
export function describePending(l: Listing): { text: string; tooltip: string } {
  const rent = l.rentField !== null && l.rentField > 1 ? ` + ${formatPln(l.rentField)}` : "";
  return { text: `${formatPln(l.price)}${rent} …`, tooltip: "Liczenie kosztów…" };
}
