// Measures how fast small models run in Chrome on WebGPU (WebLLM) with the extension's real prompt.
// Usage: node research/browser-bench/run.mjs [model,model]   (needs research/data/page.html and Playwright's Chromium)
// The model download (~0.5–1.5 GB) is cached in research/data/bench-profile between runs.
import { chromium } from "playwright-core";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { SYSTEM_PROMPT, userMessage } from "../../src/prompt.ts";
import { parseCosts, parseModelJson, monthlyTotal } from "../../src/costs.ts";
import { SCHEMA, SHOTS, SIMPLE_LABELS, SIMPLE_SYSTEM, pickListings, scoreSimple } from "./simple.mjs";

const here = new URL(".", import.meta.url).pathname;
const data = new URL("../data/", import.meta.url).pathname;
const models = (process.argv[2] ?? "Qwen3-0.6B-q4f16_1-MLC,Qwen3-1.7B-q4f16_1-MLC").split(",");

// SIMPLE=1 runs the shared short-answer task from simple.mjs over all 20 labels; otherwise the
// extension's full prompt over 8 of them.
const SIMPLE = process.env.SIMPLE === "1";
const LABELS = SIMPLE
  ? SIMPLE_LABELS
  : { 4: [[3440]], 24: [[3950]], 27: [[4100]], 34: [[2099, 2100]], 46: [[3750]], 0: [[2880, 3080]], 17: [[3278, 3333]], 44: [[3500]] };
const picked = pickListings(LABELS);

const input = {
  models,
  system: SIMPLE ? SIMPLE_SYSTEM : SYSTEM_PROMPT,
  ...(SIMPLE ? { shots: SHOTS, schema: SCHEMA } : {}),
  items: picked.map((p) => ({ id: p.listing.id, user: userMessage(p.listing) })),
};

const pwDir = homedir() + "/Library/Caches/ms-playwright/";
const chromiumDir = readdirSync(pwDir).filter((d) => d.startsWith("chromium-")).sort().pop();
const exe = `${pwDir}${chromiumDir}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const ctx = await chromium.launchPersistentContext(data + "bench-profile", {
  executablePath: exe,
  headless: false,
  args: ["--headless=new", "--enable-unsafe-webgpu", "--enable-gpu"],
});
await ctx.route("https://bench.local/**", (r) => {
  const path = new URL(r.request().url()).pathname;
  if (path === "/input.json") return r.fulfill({ json: input });
  return r.fulfill({ contentType: "text/html", body: readFileSync(here + "bench.html", "utf8") });
});
const page = await ctx.newPage();
page.on("console", (m) => m.type() === "error" && console.error("[page]", m.text()));
await page.goto("https://bench.local/bench.html");
await page.waitForFunction(() => window.__benchResult, null, { timeout: 30 * 60 * 1000, polling: 2000 });
const res = await page.evaluate(() => window.__benchResult);
await ctx.close();
writeFileSync(data + "bench-last.json", JSON.stringify(res, null, 1));

console.log("GPU:", res.gpu, res.error ? "ERROR " + res.error : "");
console.log("WebLLM small models available:", res.available.join(", "));
for (const run of res.runs) {
  if (run.error) { console.log(`\n${run.model}: ERROR ${run.error}`); continue; }
  const secs = run.items.map((i) => i.sec);
  const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  let correct = 0, badJson = 0, kindOk = 0;
  const misses = [];
  run.items.forEach((it, k) => {
    const want = picked[k];
    try {
      if (SIMPLE) {
        const r = scoreSimple(it.content, want);
        if (r.ok) correct++;
        else misses.push(`${want.listing.title.slice(0, 40)}: got ${r.total} want ${want.acc.join("/")}`);
        if (r.kindOk) kindOk++;
      } else {
        const total = monthlyTotal(parseCosts(parseModelJson(it.content), want.listing)).fixed;
        if (want.acc.includes(total)) correct++;
      }
    } catch { badJson++; }
  });
  console.log(`\n${run.model}: load ${run.loadSec.toFixed(1)}s (incl. download on first run)`);
  console.log(`  per listing: median ${med(secs).toFixed(1)}s, max ${Math.max(...secs).toFixed(1)}s`);
  console.log(`  prefill ~${med(run.items.map((i) => i.prefillTps ?? 0)).toFixed(0)} tok/s, decode ~${med(run.items.map((i) => i.decodeTps ?? 0)).toFixed(0)} tok/s, prompt ~${med(run.items.map((i) => i.promptTokens ?? 0))} tok, output ~${med(run.items.map((i) => i.outTokens ?? 0))} tok`);
  console.log(`  untuned accuracy: ${correct}/${run.items.length} correct totals${SIMPLE ? `, ${kindOk}/${run.items.length} admin status` : ""}, ${badJson} invalid outputs`);
  if (process.env.SHOW_MISSES === "1") misses.forEach((m) => console.log("    miss: " + m));
  console.log(`  => 40-listing page ≈ ${((med(secs) * 40) / 60).toFixed(1)} min sequential`);
}
