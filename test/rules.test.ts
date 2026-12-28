import assert from "node:assert/strict";
import { test } from "node:test";
import { monthlyTotal } from "../src/costs.ts";
import type { Listing } from "../src/domain.ts";
import { readCosts, ruleCosts } from "../src/rules.ts";

const read = (text: string, price = 2700, field: number | null = null) => readCosts(text, price, field);

test("czynsz najmu is the rent, czynsz administracyjny the admin fee, kaucja the deposit", () => {
  assert.deepEqual(read("Czynsz najmu 2700 zł + czynsz administracyjny 650 zł. Kaucja 3000 zł. Prąd według zużycia."), {
    rent: 2700, admin_status: "stated", admin: 650, extras: [], metered: true, deposit: 3000,
  });
});

test("Polish letters do not end a word: capitals and inflected labels still match", () => {
  const c = read("OPŁATY ADMINISTRACYJNE: 480 zł, WYWÓZ ŚMIECI 120 zł, zaliczki na wodę 90 zł");
  assert.equal(c.admin, 480);
  assert.deepEqual(c.extras, [120, 90]);
});

test("in a list where labels follow the amounts, each amount takes the label after it", () => {
  const c = read("Ładna kawalerka. 500 zł czynsz administracyjny 300 zł zaliczka na media");
  assert.equal(c.admin, 500);
  assert.deepEqual(c.extras, [300]);
});

test("spaces, dots, cents, ranges and styled digits in amounts", () => {
  assert.equal(read("Czynsz administracyjny 1 100 zł", 4000).admin, 1100);
  assert.equal(read("Czynsz administracyjny 1.100,60 zł", 4000).admin, 1101);
  assert.equal(read("Czynsz administracyjny 500-600 zł").admin, 600);
  assert.equal(read("Czynsz administracyjny 𝟔𝟓𝟎 zł").admin, 650);
});

test("a fee that differs by season counts at its higher value", () => {
  assert.equal(read("Czynsz administracyjny latem 450 zł, czynsz administracyjny zimą 700 zł").admin, 700);
});

test("OLX's field fills a missing fee, a 1 zł placeholder does not, and the text can rule the fee out", () => {
  assert.deepEqual([read("Ładne mieszkanie.", 2700, 600)].map((c) => [c.admin_status, c.admin]), [["stated", 600]]);
  assert.equal(read("Ładne mieszkanie.", 2700, 1).admin_status, "unknown");
  assert.equal(read("Mieszkanie bezczynszowe, wszystkie opłaty w cenie.").admin_status, "none");
});

test("optional parking and a second person's surcharge are not part of the total", () => {
  assert.deepEqual(read("Możliwość wynajęcia miejsca parkingowego 250 zł.").extras, []);
  assert.deepEqual(read("Miejsce postojowe w garażu 250 zł.").extras, [250]);
});

test("utilities covered by an advance, or fixed whatever the usage, are not metered", () => {
  assert.equal(read("Czynsz administracyjny 600 zł (zaliczka na wodę, ogrzewanie).").metered, false);
  assert.equal(read("Media 200 zł bez względu na zużycie.").metered, false);
  assert.equal(read("Czynsz 600 zł + prąd.").metered, true);
});

test("text built to make the patterns backtrack is still read quickly", () => {
  const started = performance.now();
  for (const piece of [" ", "dodatkow", "zł ", "+ ", "czynsz ", "1 ", "a ", "kaucja, "]) read(piece.repeat(Math.ceil(9000 / piece.length)));
  assert.ok(performance.now() - started < 5000);
});

test("the rules' costs go through the same shape as the model's: quotes for the tooltip, total in code", () => {
  const l: Listing = {
    id: "1", url: "", title: "Kawalerka", price: 2400, rentField: null, areaM2: null, rooms: null,
    geo: { lat: 0, lon: 0, exact: false }, description: "Czynsz administracyjny 600 zł, internet 50 zł.",
  };
  const c = ruleCosts(l);
  assert.deepEqual(monthlyTotal(c), { fixed: 3050, adminUnknown: false, hasMetered: false, hasUnverified: false });
  assert.equal(c.admin.kind === "stated" && c.admin.amount.quote, "Czynsz administracyjny 600 zł, internet 50 zł.");
});
