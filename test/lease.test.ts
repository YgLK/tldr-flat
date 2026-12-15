import assert from "node:assert/strict";
import { test } from "node:test";
import { describeLease, leaseTerms } from "../src/lease.ts";

const min = (text: string) => {
  const l = leaseTerms(text);
  return l?.kind === "min" ? l.months : l?.kind ?? null;
};

test("reads minimum lease length in the forms OLX listings use", () => {
  assert.equal(min("Minimalny okres najmu: 12 miesięcy"), 12);
  assert.equal(min("minimum 6 miesięcy, kaucja 3000 zł"), 6);
  assert.equal(min("Najem od 6msc | Zwierzolubne"), 6);
  assert.equal(min("Najem już od 6 m-cy I Bez prowizji"), 6);
  assert.equal(min("Elastyczny pobyt już od 3 miesięcy"), 3);
  assert.equal(min("co najmniej na 1 rok"), 12);
  assert.equal(min("Umowa na rok"), 12);
  assert.equal(min("umowa najmu zawierana na pół roku"), 6);
  assert.equal(min("min. 2 lata"), 24);
  assert.equal(min("okres najmu: 4–9 miesięcy (od września do czerwca)"), 4);
});

test("takes the shortest stated minimum, and an explicit minimum over a contract length", () => {
  assert.equal(min("Rabat przy pobycie na 12 miesięcy. Pobyt od 3 miesięcy – zapytaj"), 3);
  assert.equal(min("Umowa na rok, minimum 6 miesięcy"), 6);
});

test("long-term without a number, nothing when silent, and no false hit on unrelated numbers", () => {
  assert.equal(min("Najem długoterminowy, bez zwierząt"), "long-term");
  assert.equal(min("Mieszkanie 45 m2, 3 piętro, dostępne od zaraz"), null);
  assert.equal(min("Dostępne od 1 stycznia, kaucja 2 czynsze"), null);
});

test("tooltip line uses Polish plural forms", () => {
  assert.equal(describeLease({ kind: "min", months: 12 }), "📅 Min. 12 miesięcy");
  assert.equal(describeLease({ kind: "min", months: 3 }), "📅 Min. 3 miesiące");
  assert.equal(describeLease({ kind: "min", months: 1 }), "📅 Min. 1 miesiąc");
  assert.equal(describeLease({ kind: "long-term" }), "📅 Najem długoterminowy");
  assert.equal(describeLease(null), null);
});
