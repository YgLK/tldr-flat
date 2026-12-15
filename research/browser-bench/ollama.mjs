// Runs the shared simple extraction task (simple.mjs) on models served by a local Ollama, for models
// WebLLM has no prebuilt build of (e.g. Bielik). Accuracy here carries over; speed does not (native Metal, not WebGPU).
// Usage: ollama serve; node research/browser-bench/ollama.mjs <ollama-model>[,<ollama-model>]
import { userMessage } from "../../src/prompt.ts";
import { SCHEMA, SHOTS, SIMPLE_LABELS, SIMPLE_SYSTEM, pickListings, scoreSimple } from "./simple.mjs";

const models = process.argv[2].split(",");
const picked = pickListings(SIMPLE_LABELS);

for (const model of models) {
  let correct = 0, kindOk = 0, bad = 0;
  const promptTokens = [], misses = [];
  for (const want of picked) {
    const res = await fetch("http://localhost:11434/api/chat", {
      method: "POST",
      body: JSON.stringify({
        model,
        stream: false,
        format: SCHEMA,
        options: { temperature: 0, num_ctx: 4096 },
        messages: [{ role: "system", content: SIMPLE_SYSTEM }, ...SHOTS, { role: "user", content: userMessage(want.listing) }],
      }),
    }).then((r) => r.json());
    promptTokens.push(res.prompt_eval_count);
    try {
      const r = scoreSimple(res.message.content, want);
      if (r.ok) correct++;
      else misses.push(`${want.listing.title.slice(0, 40)}: got ${r.total} want ${want.acc.join("/")} | ${res.message.content.trim()}`);
      if (r.kindOk) kindOk++;
    } catch {
      bad++;
    }
  }
  const med = [...promptTokens].sort((a, b) => a - b)[Math.floor(promptTokens.length / 2)];
  console.log(`${model}: ${correct}/${picked.length} correct totals, ${kindOk}/${picked.length} admin status, ${bad} invalid, prompt ~${med} tok`);
  if (process.env.SHOW_MISSES === "1") misses.forEach((m) => console.log("  miss: " + m));
}
