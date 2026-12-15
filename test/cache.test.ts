import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheKey } from "../src/cache.ts";

const l = { id: "42", url: "", title: "Kawalerka", price: 2250, rentField: 700, areaM2: null, rooms: null, geo: { lat: 0, lon: 0, exact: false }, description: "Media: 700 zł" };

test("cache key is stable for the same inputs and changes with anything that changes the answer", async () => {
  const base = await cacheKey(l, "m", "prompt v1");
  assert.equal(await cacheKey(l, "m", "prompt v1"), base);
  assert.ok(base.startsWith("42:"));
  for (const other of [
    cacheKey(l, "m", "prompt v2"),
    cacheKey(l, "other-model", "prompt v1"),
    cacheKey({ ...l, title: "Kawalerka z ogródkiem" }, "m", "prompt v1"),
    cacheKey({ ...l, description: "Media: 800 zł" }, "m", "prompt v1"),
    cacheKey({ ...l, price: 2300 }, "m", "prompt v1"),
  ]) assert.notEqual(await other, base);
});
