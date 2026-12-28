import { prebuiltAppConfig } from "@mlc-ai/web-llm";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { MODELS } from "./src/student.ts";

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await build({
  entryPoints: {
    background: "src/background.ts",
    content: "src/content.ts",
    options: "src/options.ts",
    offscreen: "src/offscreen.ts",
  },
  outdir: "dist",
  bundle: true,
  format: "iife",
  target: "chrome124",
  logLevel: "info",
});
await cp("static", "dist", { recursive: true });

// The weights are downloaded from Hugging Face when the user asks for a model (src/weights.ts), but an extension may
// not download code: each model's compiled library (wasm), the one WebLLM ships for its base model, is bundled.
const LIBS = "research/data/export/wasm";
await mkdir(LIBS, { recursive: true });
await mkdir("dist/lib", { recursive: true });
for (const [id, m] of Object.entries(MODELS)) {
  const lib = prebuiltAppConfig.model_list.find((x) => x.model_id === m.base)?.model_lib;
  if (!lib) throw new Error(`no prebuilt ${m.base} in @mlc-ai/web-llm`);
  const wasm = `${LIBS}/${lib.split("/").pop()}`;
  if (!existsSync(wasm)) {
    const res = await fetch(lib);
    if (!res.ok) throw new Error(`${lib}: ${res.status}`);
    await writeFile(wasm, Buffer.from(await res.arrayBuffer()));
  }
  await copyFile(wasm, `dist/lib/${id}.wasm`);
}
