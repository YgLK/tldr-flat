import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCosts, describeFallback, describePending, formatPln, isOverBudget, knownTotal, plural, tipText } from "../src/badge.ts";

const nb = (s: string) => s.replace(/ /g, " ");

test("formats złoty with grouped thousands", () => {
  assert.equal(formatPln(3950), nb("3 950 zł"));
  assert.equal(formatPln(480), nb("480 zł"));
});

test("unknown admin makes the total a lower bound: \"od\", amber, \"Co najmniej\" and the reason in the tooltip", () => {
  const d = describeCosts({
    base: { pln: 3400, quote: "PRICE" },
    admin: { kind: "unknown" },
    fixedExtras: [{ pln: 250, quote: "ryczałt 250 zł" }],
    metered: true,
    deposit: { pln: 6800, quote: "kaucja 6800 zł" },
    unverified: [],
  });
  assert.equal(d.text, "od " + nb("3 650 zł") + " ⚡");
  assert.equal(d.tone, "partial");
  assert.deepEqual(d.tip, [
    { kind: "heading", text: "Co miesiąc" },
    { kind: "row", label: "Najem", value: nb("3 400 zł"), source: "cena z ogłoszenia" },
    { kind: "row", label: "Czynsz admin.", value: "nie podano", warn: true },
    { kind: "row", label: "Stała opłata", value: nb("250 zł"), source: "„ryczałt 250 zł”" },
    { kind: "row", label: "Co najmniej", value: nb("3 650 zł"), total: true },
    { kind: "note", text: "⚡ + media wg zużycia", warn: true },
    { kind: "heading", text: "Jednorazowo" },
    { kind: "row", label: "Kaucja", value: nb("6 800 zł"), source: "„kaucja 6800 zł”" },
  ]);
});

test("amounts not found in the listing make the total a lower bound and are named in the tooltip", () => {
  const d = describeCosts({
    base: { pln: 2000, quote: "PRICE" },
    admin: { kind: "stated", amount: { pln: 500, quote: "" } },
    fixedExtras: [],
    metered: false,
    deposit: null,
    unverified: [150],
  });
  assert.equal(d.text, "od " + nb("2 500 zł"));
  assert.equal(d.tone, "partial");
  assert.match(tipText(d.tip), /^Co miesiąc\nNajem: 2\s000\szł\nCzynsz admin.: 500\szł\nCo najmniej: 2\s500\szł\nPominięto 150\szł \(brak w ogłoszeniu\)$/);
});

test("fully known costs show only the total, in green, as \"Razem\"", () => {
  const d = describeCosts({
    base: { pln: 2300, quote: "PRICE" },
    admin: { kind: "none" },
    fixedExtras: [],
    metered: false,
    deposit: null,
    unverified: [],
  });
  assert.equal(d.text, nb("2 300 zł"));
  assert.equal(d.tone, "ok");
  assert.equal(tipText(d.tip), `Co miesiąc\nNajem: ${nb("2 300 zł")}\nCzynsz admin.: brak lub wliczony\nRazem: ${nb("2 300 zł")}`);
});

test("Polish plural forms for counts", () => {
  const f = (n: number) => plural(n, "ogłoszenie", "ogłoszenia", "ogłoszeń");
  assert.deepEqual([1, 2, 4, 5, 12, 14, 22, 25, 52, 112].map(f),
    ["ogłoszenie", "ogłoszenia", "ogłoszenia", "ogłoszeń", "ogłoszeń", "ogłoszeń", "ogłoszenia", "ogłoszeń", "ogłoszenia", "ogłoszeń"]);
});

test("known total ignores placeholder fee fields; budget check is strict and off without a limit", () => {
  const l = { id: "1", url: "", title: "", price: 2500, rentField: 1, areaM2: null, rooms: null, geo: { lat: 0, lon: 0, exact: false }, description: "" };
  assert.equal(knownTotal(l), 2500);
  assert.equal(knownTotal({ ...l, rentField: 600 }), 3100);
  assert.equal(isOverBudget(3100, 3000), true);
  assert.equal(isOverBudget(3000, 3000), false);
  assert.equal(isOverBudget(9999, null), false);
});

test("while the model works the rules' total is marked as not final; if it fails that total stands, with the reason", () => {
  const costs = { base: { pln: 2700, quote: "PRICE" }, admin: { kind: "unknown" }, fixedExtras: [], metered: true, deposit: null, unverified: [] } as const;
  const c = { ...costs, fixedExtras: [], unverified: [] };
  assert.equal(describePending(c).text, "od " + nb("2 700 zł") + " …");
  assert.match(tipText(describePending(c).tip), /^Wstępny wynik z reguł/);
  const d = describeFallback(c, "brak WebGPU");
  assert.equal(d.text, "od " + nb("2 700 zł") + " ⚡");
  assert.match(tipText(d.tip), /Wynik z reguł, bo model nie odpowiedział: brak WebGPU$/);
});
