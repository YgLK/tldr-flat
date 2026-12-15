// Measures how fast small models run in Chrome on WebGPU (WebLLM) with the extension's real prompt.
// Usage: node research/browser-bench/run.mjs [model,model]   (needs research/data/page.html and Playwright's Chromium)
// The model download (~0.5–1.5 GB) is cached in research/data/bench-profile between runs.
import { chromium } from "playwright-core";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { SYSTEM_PROMPT, userMessage } from "../../src/prompt.ts";
import { parseListings } from "../../src/olx-state.ts";
import { parseCosts, parseModelJson, monthlyTotal } from "../../src/costs.ts";

const here = new URL(".", import.meta.url).pathname;
const data = new URL("../data/", import.meta.url).pathname;
const models = (process.argv[2] ?? "Qwen3-0.6B-q4f16_1-MLC,Qwen3-1.7B-q4f16_1-MLC").split(",");

// Same hand labels as research/eval.py (fixed monthly total), keyed by listing id.
const ads = JSON.parse(readFileSync(data + "ads.json", "utf8"));
// SIMPLE=1: short prompt, two worked examples, a flat answer without quotes, and schema-constrained JSON,
// over all 20 labels. Measures whether a model can find the numbers at all, separate from formatting.
const SIMPLE = process.env.SIMPLE === "1";
const LABELS = SIMPLE
  ? { 4: [[3440], "none"], 15: [[2300], "none"], 24: [[3950], "stated"], 27: [[4100], "stated"], 33: [[1600], "none"], 34: [[2099, 2100], "none"],
      36: [[2500], "none"], 40: [[2635, 3000, 3035], "any"], 41: [[2500], "any"], 46: [[3750], "stated"], 47: [[1499, 1500], "none"], 49: [[2300], "none"],
      0: [[2880, 3080], "stated"], 6: [[1660], "stated"], 11: [[1999, 2199], "stated"], 17: [[3278, 3333], "stated"], 22: [[2070], "stated"],
      29: [[4130], "stated"], 37: [[3200], "stated"], 44: [[3500], "stated"] }
  : { 4: [[3440]], 24: [[3950]], 27: [[4100]], 34: [[2099, 2100]], 46: [[3750]], 0: [[2880, 3080]], 17: [[3278, 3333]], 44: [[3500]] };
const byId = Object.fromEntries(parseListings(readFileSync(data + "page.html", "utf8")).map((l) => [l.id, l]));
const picked = Object.entries(LABELS).map(([i, [acc, kind]]) => ({ listing: byId[String(ads[i].id)], acc, kind }));

const SIMPLE_SYSTEM = `Read a Polish flat rental listing and return JSON with the monthly costs:
rent = base rent paid to the owner (odstępne, czynsz najmu, cena).
admin_status = "stated" if an admin fee (czynsz administracyjny, opłaty administracyjne, czynsz + media as one fixed sum) is given, "none" if the text says there is none or it is included (bezczynszowe, w cenie, brak czynszu), else "unknown".
admin = that admin fee in zł, 0 if none or unknown. The field "czynsz (dodatkowo)" of 0 or 1 is a placeholder; trust the description.
extras = sum of other fixed monthly payments (ryczałt, zaliczka na media, internet, required parking), 0 if none.
metered = true if some costs are paid by usage (prąd/woda wg zużycia, wg liczników).
Ignore kaucja and prowizja.`;
const SHOTS = [
  { role: "user", content: "TITLE: Kawalerka Podgórze\nPRICE: 2100 zł\nFIELD czynsz (dodatkowo): 1\nDESCRIPTION:\nWynajmę kawalerkę 28 m2. Cena najmu 2100 zł + czynsz administracyjny 450 zł + internet 50 zł. Prąd wg licznika. Kaucja 2100 zł." },
  { role: "assistant", content: '{"rent":2100,"admin_status":"stated","admin":450,"extras":50,"metered":true}' },
  { role: "user", content: "TITLE: 2 pokoje bezczynszowe Nowa Huta\nPRICE: 2400 zł\nFIELD czynsz (dodatkowo): null\nDESCRIPTION:\nMieszkanie bezczynszowe, opłaty administracyjne są w cenie najmu. Ryczałt za ogrzewanie 200 zł miesięcznie. Media według zużycia ok. 300 zł. Kaucja 2400 zł." },
  { role: "assistant", content: '{"rent":2400,"admin_status":"none","admin":0,"extras":200,"metered":true}' },
];
const SCHEMA = {
  type: "object",
  properties: {
    rent: { type: "integer" },
    admin_status: { type: "string", enum: ["stated", "none", "unknown"] },
    admin: { type: "integer" },
    extras: { type: "integer" },
    metered: { type: "boolean" },
  },
  required: ["rent", "admin_status", "admin", "extras", "metered"],
};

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
        const j = parseModelJson(it.content.replace(/<think>[\s\S]*?<\/think>/, ""));
        const total = j.rent + (j.admin_status === "stated" ? j.admin : 0) + j.extras;
        if (want.acc.includes(total)) correct++;
        else misses.push(`${want.listing.title.slice(0, 40)}: got ${total} (${it.content.replace(/<think>[\s\S]*?<\/think>/, "").trim()}) want ${want.acc.join("/")}`);
        if (want.kind === "any" || j.admin_status === want.kind) kindOk++;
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
