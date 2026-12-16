import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { monthlyTotal, parseModelJson } from "../src/costs.ts";
import type { Listing } from "../src/domain.ts";
import { parseListings } from "../src/olx-state.ts";
import { STUDENT_SYSTEM, amountInText, parseStudent, snippet, userMessage } from "../src/student.ts";

const [placeholder, bezczynszowe, metered] = parseListings(
  readFileSync(new URL("./fixtures/search.html", import.meta.url), "utf8"),
) as [Listing, Listing, Listing];

test("prompt and user message are byte for byte what the students were trained on", () => {
  assert.equal(
    STUDENT_SYSTEM,
    'Extract monthly rental costs and deposit from a Polish OLX flat listing. Return ONLY JSON: {"rent":int,"admin_status":"stated"|"none"|"unknown","admin":int,"extras":[int,...],"metered":bool,"deposit":int|null}.',
  );
  assert.equal(userMessage({ ...bezczynszowe, title: "T", description: "D" }), "TITLE: T\nPRICE: 2300 zł\nFIELD czynsz (dodatkowo): null\nDESCRIPTION:\nD");
});

test("grounded answer: amounts from the text, total in code, deposit kept out of it", () => {
  const c = parseStudent(
    parseModelJson('{"rent":2950,"admin_status":"stated","admin":480,"extras":[250],"metered":false,"deposit":3000}'),
    placeholder,
  );
  assert.deepEqual(monthlyTotal(c), { fixed: 2950 + 480 + 250, adminUnknown: false, hasMetered: false, hasUnverified: false });
  assert.equal(c.base.quote, "PRICE");
  assert.equal(c.admin.kind === "stated" && c.admin.amount.quote, "…Odstępne 2950 zł. Czynsz administracyjny 480 zł miesięcznie. Ryczałt za media 250 zł.…");
  assert.equal(c.deposit?.pln, 3000);
});

test("an amount the listing does not contain is left out and flagged; an invented admin fee becomes unknown", () => {
  const c = parseStudent({ rent: 2950, admin_status: "stated", admin: 777, extras: [250, 999], metered: false, deposit: 5555 }, placeholder);
  assert.equal(c.admin.kind, "unknown");
  assert.deepEqual(c.fixedExtras.map((e) => e.pln), [250]);
  assert.deepEqual(c.unverified, [777, 999]);
  assert.equal(c.deposit, null);
  assert.deepEqual(monthlyTotal(c), { fixed: 3200, adminUnknown: true, hasMetered: false, hasUnverified: true });
});

test("Qwen's empty think block and prose around the JSON are ignored", () => {
  assert.deepEqual(parseModelJson('<think>\n\n</think>\n\n{"rent":1}'), { rent: 1 });
  assert.deepEqual(parseModelJson('Here: {"rent":1} done'), { rent: 1 });
});

test("a rent that is not in the text falls back to the price", () => {
  const c = parseStudent({ rent: 2100, admin_status: "none", admin: 0, extras: [], metered: false, deposit: null }, bezczynszowe);
  assert.deepEqual(c.base, { pln: 2300, quote: "PRICE" });
  assert.deepEqual(c.unverified, [2100]);
  assert.equal(c.admin.kind, "none");
});

test("admin equal to the fee field and metered utilities", () => {
  const c = parseStudent({ rent: 3400, admin_status: "stated", admin: 600, extras: [], metered: true, deposit: null }, metered);
  assert.deepEqual(monthlyTotal(c), { fixed: 4000, adminUnknown: false, hasMetered: true, hasUnverified: false });
});

test("a deposit of N rents counts as grounded; non-objects are rejected", () => {
  assert.equal(amountInText(5900, placeholder, 2950), true);
  assert.equal(amountInText(5900, placeholder), false);
  assert.throws(() => parseStudent([], placeholder));
});

test("snippet finds 1 500 written with a separator and not inside another number", () => {
  const l = { ...bezczynszowe, description: "Kaucja 11500 zł. Czynsz najmu 1 500 zł + media." };
  assert.equal(snippet(1500, l), "Kaucja 11500 zł. Czynsz najmu 1 500 zł + media.");
  assert.equal(snippet(500, l), "");
});
