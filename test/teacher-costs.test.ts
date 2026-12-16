import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { monthlyTotal, parseCosts, parseModelJson } from "../research/browser-bench/teacher-costs.ts";
import type { Listing } from "../src/domain.ts";
import { parseListings } from "../src/olx-state.ts";

const [placeholder, bezczynszowe, metered] = parseListings(
  readFileSync(new URL("./fixtures/search.html", import.meta.url), "utf8"),
) as [Listing, Listing, Listing];

test("placeholder rent field of 1 zł, real fees from the description: total is the sum of stated amounts", () => {
  const costs = parseCosts(
    {
      base_rent: { pln: 2950, quote: "Odstępne 2950 zł" },
      admin: { kind: "stated", pln: 480, quote: "Czynsz  administracyjny 480 zł" },
      fixed_extras: [
        { label: "media", pln: 250, quote: "Ryczałt za media 250 zł", mandatory: true },
        { label: "kaucja", pln: 3000, quote: "Kaucja 3000 zł", mandatory: true },
      ],
      metered: [],
    },
    placeholder,
  );
  assert.equal(costs.admin.kind, "stated");
  assert.deepEqual(monthlyTotal(costs), { fixed: 2950 + 480 + 250 + 3000, adminUnknown: false, hasMetered: false });
});

test("genuine bezczynszowe: admin is none, nothing added, admin not flagged unknown", () => {
  const costs = parseCosts(
    {
      base_rent: { pln: 2300, quote: "PRICE" },
      admin: { kind: "none", pln: null, quote: "Mieszkanie bezczynszowe" },
      fixed_extras: [],
      metered: [],
    },
    bezczynszowe,
  );
  assert.deepEqual(costs.admin, { kind: "none", quote: "Mieszkanie bezczynszowe" });
  assert.deepEqual(monthlyTotal(costs), { fixed: 2300, adminUnknown: false, hasMetered: false });
});

test("hallucinated admin quote is dropped and admin becomes unknown", () => {
  const costs = parseCosts(
    {
      base_rent: { pln: 3400, quote: "PRICE" },
      admin: { kind: "stated", pln: 900, quote: "Czynsz administracyjny 900 zł" },
      fixed_extras: [{ label: "internet", pln: 80, quote: "internet 80 zł w cenie", mandatory: true }],
      metered: [{ label: "prąd", estimate_pln: null, quote: "Prąd i woda wg liczników" }],
    },
    metered,
  );
  assert.deepEqual(costs.admin, { kind: "unknown" });
  assert.deepEqual(costs.fixedExtras, []);
  assert.deepEqual(monthlyTotal(costs), { fixed: 3400, adminUnknown: true, hasMetered: true });
});

test("quote matching ignores case and whitespace; FIELD only counts when it equals the structured field", () => {
  const ok = parseCosts(
    { base_rent: { pln: 3400, quote: "PRICE" }, admin: { kind: "stated", pln: 600, quote: "FIELD" } },
    metered,
  );
  assert.equal(monthlyTotal(ok).fixed, 4000);
  const spoofed = parseCosts(
    { base_rent: { pln: 3400, quote: "PRICE" }, admin: { kind: "stated", pln: 700, quote: "FIELD" } },
    metered,
  );
  assert.equal(spoofed.admin.kind, "unknown");
  const loose = parseCosts(
    { base_rent: { pln: 3400, quote: "PRICE" }, admin: { kind: "stated", pln: 600, quote: "czynsz DO\n spółdzielni 600 ZŁ" } },
    metered,
  );
  assert.equal(loose.admin.kind, "stated");
});

test("non-numeric amounts, optional extras and a none-without-quote are dropped", () => {
  const costs = parseCosts(
    {
      base_rent: { pln: "dużo", quote: "Odstępne 2950 zł" },
      admin: { kind: "none", pln: null, quote: null },
      fixed_extras: [
        { label: "a", pln: "250", quote: "Ryczałt za media 250 zł", mandatory: true },
        { label: "b", pln: 250, quote: "Ryczałt za media 250 zł", mandatory: false },
      ],
    },
    placeholder,
  );
  assert.deepEqual(costs.base, { pln: 2950, quote: "PRICE" });
  assert.deepEqual(costs.admin, { kind: "unknown" });
  assert.deepEqual(costs.fixedExtras, []);
});

test("model JSON in a code fence parses; non-object output is rejected", () => {
  assert.deepEqual(parseModelJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parseCosts([], placeholder));
});

test("rounds each amount to whole złoty before summing", async () => {
  const { parseCosts, monthlyTotal } = await import("../research/browser-bench/teacher-costs.ts");
  const l = { id: "1", url: "", title: "Mieszkanie", price: 2400, rentField: null, areaM2: null, rooms: null, geo: { lat: 0, lon: 0, exact: false },
    description: "CENA WYNAJMU: 2400,00 zł + opłaty eksploatacyjne stałe 447,23 zł oraz zaliczka na C.O. 132,37 zł" };
  const c = parseCosts({
    base_rent: { pln: 2400, quote: "PRICE" },
    admin: { kind: "stated", pln: 447.23, quote: "opłaty eksploatacyjne stałe 447,23 zł" },
    fixed_extras: [{ label: "zaliczka na C.O.", pln: 132.37, quote: "zaliczka na C.O. 132,37 zł", mandatory: true }],
    metered: [],
  }, l);
  assert.equal(monthlyTotal(c).fixed, 2979);
});

test("an admin fee taken from a decimal fee field still validates after rounding", () => {
  const l = { id: "2", url: "", title: "M", price: 2600, rentField: 786.34, areaM2: null, rooms: null, geo: { lat: 0, lon: 0, exact: false }, description: "Mieszkanie 40m2" };
  const c = parseCosts({ base_rent: { pln: 2600, quote: "PRICE" }, admin: { kind: "stated", pln: 786.34, quote: "FIELD" }, fixed_extras: [], metered: [] }, l);
  assert.equal(c.admin.kind, "stated");
  assert.equal(monthlyTotal(c).fixed, 3386);
});
