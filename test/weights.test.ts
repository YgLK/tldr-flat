import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { deleteWeights, downloadWeights, weightsUrl } from "../src/weights.ts";

const LFM = weightsUrl("lfm2.5-1.2b");
const OLD = LFM.replace(/resolve\/.*/, "resolve/older/");
const QWEN = weightsUrl("qwen3-1.7b");
const MANIFEST = { records: [{ dataPath: "a.bin", nbytes: 300 }, { dataPath: "b.bin", nbytes: 100 }] };

/** The Cache API over plain sets of URLs; `add` stands for the network. */
let stores: Record<string, string[]>;
let requested: string[];
beforeEach(() => {
  stores = {};
  requested = [];
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      keys: async () => Object.keys(stores),
      open: async (name: string) => {
        stores[name] ??= [];
        return {
          keys: async () => stores[name]!.map((url) => ({ url })),
          match: async (url: string) => (stores[name]!.includes(url) ? Response.json(MANIFEST) : undefined),
          add: async (r: Request) => {
            r.signal.throwIfAborted();
            requested.push(r.url.replace(LFM, ""));
            stores[name]!.push(r.url);
          },
          delete: async (url: string) => void (stores[name] = stores[name]!.filter((u) => u !== url)),
        };
      },
    },
  });
});

test("a download fetches every file WebLLM asks for and reports the share of bytes done", async () => {
  const shares: number[] = [];
  await downloadWeights("lfm2.5-1.2b", new AbortController().signal, (s) => shares.push(s));
  assert.deepEqual(stores, {
    "webllm/config": [`${LFM}mlc-chat-config.json`],
    "webllm/model": ["tokenizer.json", "tensor-cache.json", "a.bin", "b.bin"].map((f) => LFM + f),
  });
  assert.deepEqual(shares, [0.75, 1]);
});

test("a new try skips the files already there, and an aborted one stops", async () => {
  stores = { "webllm/config": [`${LFM}mlc-chat-config.json`], "webllm/model": [`${LFM}tokenizer.json`, `${LFM}tensor-cache.json`, `${LFM}a.bin`] };
  await assert.rejects(downloadWeights("lfm2.5-1.2b", AbortSignal.abort(), () => {}));
  assert.deepEqual(requested, []);
  await downloadWeights("lfm2.5-1.2b", new AbortController().signal, () => {});
  assert.deepEqual(requested, ["b.bin"]);
});

test("deleting a model leaves the other one alone; after a download only older versions' files go", async () => {
  const full = () => ({ "webllm/model": [`${LFM}a.bin`, `${OLD}a.bin`, `${QWEN}a.bin`], "webllm/config": [`${LFM}c.json`] });
  stores = full();
  await deleteWeights("lfm2.5-1.2b", { keepCurrent: true });
  assert.deepEqual(stores, { "webllm/model": [`${LFM}a.bin`, `${QWEN}a.bin`], "webllm/config": [`${LFM}c.json`] });
  stores = full();
  await deleteWeights("lfm2.5-1.2b");
  assert.deepEqual(stores, { "webllm/model": [`${QWEN}a.bin`], "webllm/config": [] });
});
