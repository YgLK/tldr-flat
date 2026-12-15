import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUsd } from "../src/openrouter.ts";
import { addSpend, type Spend } from "../src/spend.ts";

test("addSpend accumulates paid calls and cache hits without touching `since`", () => {
  let s: Spend = { usd: 0, analyzed: 0, fromCache: 0, since: "2026-12-15" };
  s = addSpend(s, { usd: 0.0003, analyzed: 1 });
  s = addSpend(s, { usd: 0.0003, analyzed: 1 });
  s = addSpend(s, { fromCache: 1 });
  assert.equal(s.analyzed, 2);
  assert.equal(s.fromCache, 1);
  assert.ok(Math.abs(s.usd - 0.0006) < 1e-12);
  assert.equal(s.since, "2026-12-15");
});

test("parseUsd reads usage.cost, and treats missing, non-number, negative or null as 0", () => {
  assert.equal(parseUsd({ usage: { cost: 3.5e-6 } }), 3.5e-6);
  assert.equal(parseUsd({}), 0);
  assert.equal(parseUsd({ usage: {} }), 0);
  assert.equal(parseUsd({ usage: { cost: "0.1" } }), 0);
  assert.equal(parseUsd({ usage: { cost: -1 } }), 0);
  assert.equal(parseUsd({ usage: { cost: null } }), 0);
});
