import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseListings, usableRentField } from "../src/olx-state.ts";

const html = readFileSync(new URL("./fixtures/search.html", import.meta.url), "utf8");

test("parses listings from the inline prerendered state and drops ads without a price", () => {
  const listings = parseListings(html);
  assert.deepEqual(listings.map((l) => l.id), ["9000001", "9000002", "9000003"]);
});

test("maps fields, treats a missing rent field as null and a 1 zł placeholder as 1", () => {
  const [a, b, c] = parseListings(html);
  assert.equal(a?.price, 2950);
  assert.equal(a?.rentField, 1);
  assert.equal(a?.areaM2, 45.5);
  assert.equal(a?.rooms, "two");
  assert.equal(b?.rentField, null);
  assert.equal(c?.rentField, 600);
  assert.equal(a?.url, "https://www.olx.pl/d/oferta/przykladowa-dwa-pokoje-CID3-ID9000001.html");
});

test("flags exact coordinates only when OLX shows the detailed map", () => {
  const [a, , c] = parseListings(html);
  assert.equal(a?.geo.exact, false);
  assert.equal(c?.geo.exact, true);
  assert.deepEqual(c?.geo, { lat: 50.04, lon: 19.95, exact: true });
});

test("description is plain text: tags stripped, entities decoded, whitespace collapsed", () => {
  const [a, b] = parseListings(html);
  assert.equal(
    a?.description,
    "Do wynajęcia 2 pokoje. Odstępne 2950 zł. Czynsz administracyjny 480 zł miesięcznie. Ryczałt za media 250 zł. Kaucja 3000 zł & prowizja brak.",
  );
  assert.equal(b?.description, "Mieszkanie bezczynszowe, wszystkie opłaty w cenie najmu.");
});

test("returns no listings when the page has no state", () => {
  assert.deepEqual(parseListings("<html><script>var a=1</script></html>"), []);
});

test("drops a czynsz field at or above the price: a repeated price or a typo", () => {
  assert.equal(usableRentField(80000, 2000), null);
  assert.equal(usableRentField(1900, 1900), null);
  assert.equal(usableRentField(1400, 2200), 1400);
  assert.equal(usableRentField(1, 1600), 1);
  assert.equal(usableRentField(null, 1600), null);
});
