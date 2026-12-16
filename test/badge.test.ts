import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCosts, formatPln, isOverBudget, knownTotal, plural } from "../src/badge.ts";

const nb = (s: string) => s.replace(/ /g, " ");

test("formats złoty with grouped thousands", () => {
  assert.equal(formatPln(3950), nb("3 950 zł"));
  assert.equal(formatPln(480), nb("480 zł"));
});

test("badge shows fixed total, flags unknown admin and metered costs, tooltip quotes the source", () => {
  const d = describeCosts({
    base: { pln: 3400, quote: "PRICE" },
    admin: { kind: "unknown" },
    fixedExtras: [{ pln: 250, quote: "ryczałt 250 zł" }],
    metered: true,
    deposit: { pln: 6800, quote: "kaucja 6800 zł" },
    unverified: [],
  });
  assert.equal(d.text, nb("3 650 zł") + " +? ⚡");
  assert.match(d.tooltip, /^\+\? czynsz administracyjny nie podany\n⚡ nie wliczono: media płatne wg zużycia\n/);
  assert.match(d.tooltip, /„ryczałt 250 zł”/);
  assert.match(d.tooltip, /Czynsz administracyjny: nie podano/);
  assert.match(d.tooltip, /Kaucja \(jednorazowo\): 6\s800\szł \(„kaucja 6800 zł”\)$/);
});

test("amounts not found in the listing add +? and are named in the tooltip", () => {
  const d = describeCosts({
    base: { pln: 2000, quote: "PRICE" },
    admin: { kind: "stated", amount: { pln: 500, quote: "" } },
    fixedExtras: [],
    metered: false,
    deposit: null,
    unverified: [150],
  });
  assert.equal(d.text, nb("2 500 zł") + " +?");
  assert.match(d.tooltip, /^\+\? pominięto kwoty, których nie ma w ogłoszeniu: 150\szł\n/);
  assert.match(d.tooltip, /Czynsz administracyjny: 500\szł\n/);
});

test("fully known costs show only the total", () => {
  const d = describeCosts({
    base: { pln: 2300, quote: "PRICE" },
    admin: { kind: "none" },
    fixedExtras: [],
    metered: false,
    deposit: null,
    unverified: [],
  });
  assert.equal(d.text, nb("2 300 zł"));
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
