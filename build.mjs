import { prebuiltAppConfig } from "@mlc-ai/web-llm";
import { build } from "esbuild";
import { constants, existsSync } from "node:fs";
import { copyFile, cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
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

// Models: the converted students from research/train/export_webllm.py plus the compiled library (wasm) of the
// prebuilt WebLLM model each one reuses, laid out the way WebLLM requests them: models/<id>/resolve/main/<file>.
// Files are cloned (copy-on-write on APFS), so the 1.5 GB costs no extra disk there.
// The students trained on DeepSeek's labels ship. The ones trained on Claude Sonnet's labels (export/<id>-q4f16_1-MLC)
// stay in research for comparison only: Anthropic's terms forbid training models on Claude's outputs (docs/decisions.md).
const EXPORT = "research/data/export";
for (const [id, m] of Object.entries(MODELS)) {
  const src = `${EXPORT}/${id}-deepseek-q4f16_1-MLC`;
  if (!existsSync(src)) {
    console.warn(`! ${src} missing: ${id} will not load. Build it with research/train/export_webllm.py.`);
    continue;
  }
  const dst = `dist/models/${id}/resolve/main`;
  await mkdir(dst, { recursive: true });
  for (const f of await readdir(src)) await copyFile(`${src}/${f}`, `${dst}/${f}`, constants.COPYFILE_FICLONE);

  const lib = prebuiltAppConfig.model_list.find((x) => x.model_id === m.base)?.model_lib;
  if (!lib) throw new Error(`no prebuilt ${m.base} in @mlc-ai/web-llm`);
  const wasm = `${EXPORT}/wasm/${lib.split("/").pop()}`;
  if (!existsSync(wasm)) {
    const res = await fetch(lib);
    if (!res.ok) throw new Error(`${lib}: ${res.status}`);
    await mkdir(`${EXPORT}/wasm`, { recursive: true });
    await writeFile(wasm, Buffer.from(await res.arrayBuffer()));
  }
  await copyFile(wasm, `${dst}/lib.wasm`, constants.COPYFILE_FICLONE);
  console.log(`  dist/models/${id}`);
}
