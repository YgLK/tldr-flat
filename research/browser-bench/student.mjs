// Runs a trained student, converted for WebLLM, in Chrome on WebGPU over the 145 test listings.
// Usage: node research/browser-bench/student.mjs <run> [base-model-id]
//   run:  a folder in research/data/export, e.g. qwen3-1.7b-q4f16_1-MLC (from research/train/export_webllm.py)
//   base: the prebuilt WebLLM model whose compiled library it reuses (default: guessed from the run name)
// Writes research/data/runs/<run>-webllm/{test_preds.jsonl,bench.json}; score them with
//   python3 -I research/train/eval_student.py --from-predictions research/data/runs/<run>-webllm/test_preds.jsonl
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { runInBrowser } from "./launch.mjs";

const data = new URL("../data/", import.meta.url).pathname;
const run = process.argv[2];
const BASES = { "qwen3-1.7b": "Qwen3-1.7B-q4f16_1-MLC", "lfm2.5-1.2b": "LFM2.5-1.2B-Instruct-q4f16_1-MLC" };
const base = process.argv[3] ?? Object.entries(BASES).find(([k]) => run?.startsWith(k))?.[1];
if (!run || !base) throw new Error("usage: student.mjs <export-folder> [base-model-id]");

const rows = readFileSync(data + "sft/test.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  .slice(0, Number(process.env.LIMIT) || undefined);
const input = {
  models: [run],
  custom: [{ model_id: run, base_id: base, url: `models/${run}/` }],
  maxTokens: 128,
  // Qwen3 was trained with its chat template's empty <think></think> block (enable_thinking=False); LFM has no such switch.
  thinkingSwitch: run.startsWith("qwen3"),
  // The same messages the student was trained and evaluated on: its one-sentence prompt and the listing.
  items: rows.map((r) => ({ id: r.id, system: r.messages[0].content, user: r.messages[1].content })),
};

const res = await runInBrowser(input, { modelsDir: data + "export" });
const out = `${data}runs/${run}-webllm/`;
mkdirSync(out, { recursive: true });
writeFileSync(out + "bench.json", JSON.stringify(res, null, 1));
const r = res.runs[0];
if (res.error || r?.error) throw new Error(res.error ?? r.error);
writeFileSync(out + "test_preds.jsonl", r.items.map((i) => JSON.stringify({ id: i.id, content: i.content })).join("\n") + "\n");

const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const ms = (k) => med(r.items.map((i) => i[k] ?? 0));
console.log(`GPU: ${res.gpu}`);
console.log(`${run} on ${base}'s library: load ${r.loadSec.toFixed(1)}s (incl. download on first run)`);
console.log(`  per listing: median ${(ms("sec") * 1000).toFixed(0)} ms, max ${(Math.max(...r.items.map((i) => i.sec)) * 1000).toFixed(0)} ms`);
console.log(`  prompt ~${ms("promptTokens")} tok, output ~${ms("outTokens")} tok, prefill ~${ms("prefillTps").toFixed(0)} tok/s, decode ~${ms("decodeTps").toFixed(0)} tok/s`);
console.log(`  => 40-listing page ≈ ${((ms("sec") * 40) / 60).toFixed(1)} min sequential`);
console.log(`Predictions: ${out}test_preds.jsonl`);
