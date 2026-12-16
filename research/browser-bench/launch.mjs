// Opens bench.html in Chrome for Testing with WebGPU, feeds it `input`, and returns window.__benchResult.
// Model downloads are cached in research/data/bench-profile between runs.
import { chromium } from "playwright-core";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const data = new URL("../data/", import.meta.url).pathname;

/**
 * Serves the bench on http://127.0.0.1 (a secure context, so WebGPU works): /bench.html, /input.json, and
 * with `modelsDir` the local models at /models/<folder>/resolve/main/<file>, the layout WebLLM asks for.
 * Model files are streamed: passing 150 MB shards through Playwright's request interception kills the browser.
 */
function serve(input, modelsDir) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/input.json") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(input));
    if (path === "/bench.html") return res.writeHead(200, { "Content-Type": "text/html" }).end(readFileSync(here + "bench.html"));
    if (modelsDir && path.startsWith("/models/")) {
      const file = join(modelsDir, path.slice("/models/".length).replace("/resolve/main/", "/"));
      if (file.startsWith(modelsDir) && existsSync(file) && statSync(file).isFile()) {
        res.writeHead(200, { "Content-Length": statSync(file).size });
        return createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404).end();
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

/** `modelsDir`: folder whose subfolders are locally converted models, referenced in input.custom as "models/<folder>/". */
export async function runInBrowser(input, { modelsDir } = {}) {
  const server = await serve(input, modelsDir);
  const origin = `http://127.0.0.1:${server.address().port}/`;
  const pwDir = homedir() + "/Library/Caches/ms-playwright/";
  const chromiumDir = readdirSync(pwDir).filter((d) => d.startsWith("chromium-")).sort().pop();
  const exe = `${pwDir}${chromiumDir}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
  const ctx = await chromium.launchPersistentContext(data + "bench-profile", {
    executablePath: exe,
    headless: false,
    args: ["--headless=new", "--enable-unsafe-webgpu", "--enable-gpu"],
  });
  try {
    const page = await ctx.newPage();
    page.on("console", (m) => (m.type() === "error" || process.env.VERBOSE) && console.error("[page]", m.text()));
    page.on("crash", () => console.error("[page] crashed"));
    await page.goto(origin + "bench.html");
    await page.waitForFunction(() => window.__benchResult, null, { timeout: 120 * 60 * 1000, polling: 2000 });
    return await page.evaluate(() => window.__benchResult);
  } finally {
    await ctx.close();
    server.close();
  }
}
