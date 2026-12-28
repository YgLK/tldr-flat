import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { deleteWeights, weightsUrl } from "../src/weights.ts";

const LFM = weightsUrl("lfm2.5-1.2b");
const OLD = LFM.replace(/resolve\/.*/, "resolve/older/");
const QWEN = weightsUrl("qwen3-1.7b");

let stores: Record<string, string[]>;
beforeEach(() => {
  stores = { "webllm/model": [`${LFM}a.bin`, `${OLD}a.bin`, `${QWEN}a.bin`], "webllm/config": [`${LFM}c.json`], other: [`${LFM}a.bin`] };
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      keys: async () => Object.keys(stores),
      open: async (name: string) => ({
        keys: async () => stores[name]!.map((url) => ({ url })),
        delete: async (url: string) => void (stores[name] = stores[name]!.filter((u) => u !== url)),
      }),
    },
  });
});

test("deleting a model removes its files from every WebLLM cache and leaves the other model alone", async () => {
  await deleteWeights("lfm2.5-1.2b");
  assert.deepEqual(stores, { "webllm/model": [`${QWEN}a.bin`], "webllm/config": [], other: [`${LFM}a.bin`] });
});

test("after a download only the files of older versions go", async () => {
  await deleteWeights("lfm2.5-1.2b", { keepCurrent: true });
  assert.deepEqual(stores, { "webllm/model": [`${LFM}a.bin`, `${QWEN}a.bin`], "webllm/config": [`${LFM}c.json`], other: [`${LFM}a.bin`] });
});
