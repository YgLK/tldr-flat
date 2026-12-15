import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCosts, formatPln, plural } from "../src/badge.ts";

const nb = (s: string) => s.replace(/ /g, " ");

test("formats złoty with grouped thousands", () => {
  assert.equal(formatPln(3950), nb("3 950 zł"));
  assert.equal(formatPln(480), nb("480 zł"));
});

test("badge shows fixed total, flags unknown admin and metered costs, tooltip quotes the source", () => {
  const d = describeCosts({
    base: { pln: 3400, quote: "PRICE" },
    admin: { kind: "unknown" },
    fixedExtras: [{ label: "Ryczałt", pln: 250, quote: "ryczałt 250 zł" }],
    metered: [{ label: "Prąd", estimatePln: null, quote: "prąd wg liczników" }],
  });
  assert.equal(d.text, nb("3 650 zł") + " +? ⚡");
  assert.match(d.tooltip, /^\+\? czynsz administracyjny nie podany\n⚡ media wg zużycia dodatkowo\n/);
  assert.match(d.tooltip, /„ryczałt 250 zł”/);
  assert.match(d.tooltip, /Czynsz administracyjny: nie podano/);
});

test("fully known costs show only the total", () => {
  const d = describeCosts({
    base: { pln: 2300, quote: "PRICE" },
    admin: { kind: "none", quote: "bezczynszowe" },
    fixedExtras: [],
    metered: [],
  });
  assert.equal(d.text, nb("2 300 zł"));
});

test("Polish plural forms for counts", () => {
  const f = (n: number) => plural(n, "ogłoszenie", "ogłoszenia", "ogłoszeń");
  assert.deepEqual([1, 2, 4, 5, 12, 14, 22, 25, 52, 112].map(f),
    ["ogłoszenie", "ogłoszenia", "ogłoszenia", "ogłoszeń", "ogłoszeń", "ogłoszeń", "ogłoszenia", "ogłoszeń", "ogłoszenia", "ogłoszeń"]);
});
