import assert from "node:assert/strict";
import { test } from "node:test";
import { readSettings } from "../src/settings.ts";
import { MODELS } from "../src/student.ts";

const commit = MODELS["lfm2.5-1.2b"].commit;

test("a fresh install, or one from before the rules, uses the rules", () => {
  assert.deepEqual(readSettings({}), { active: null, downloaded: [] });
  assert.deepEqual(readSettings({ model: "lfm2.5-1.2b" }), { active: null, downloaded: [] });
});

test("a model counts as downloaded, and can be active, only with the current weights", () => {
  assert.deepEqual(readSettings({ activeModel: "lfm2.5-1.2b", downloaded: { "lfm2.5-1.2b": commit } }), { active: "lfm2.5-1.2b", downloaded: ["lfm2.5-1.2b"] });
  assert.deepEqual(readSettings({ activeModel: "lfm2.5-1.2b", downloaded: { "lfm2.5-1.2b": "older" } }), { active: null, downloaded: [] });
  assert.deepEqual(readSettings({ activeModel: "qwen3-1.7b", downloaded: { "lfm2.5-1.2b": commit } }), { active: null, downloaded: ["lfm2.5-1.2b"] });
});

test("values that are not ours are ignored", () => {
  assert.deepEqual(readSettings({ activeModel: "toString", downloaded: { toString: "x", other: commit } }), { active: null, downloaded: [] });
  assert.deepEqual(readSettings({ activeModel: 3, downloaded: "yes" }), { active: null, downloaded: [] });
});
