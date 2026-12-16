// Hidden extension page that runs the student on WebGPU. The background worker creates it on the first
// listing and sends it one listing at a time; it keeps the model loaded until it sits idle.
import { CreateMLCEngine, prebuiltAppConfig, type MLCEngine } from "@mlc-ai/web-llm";
import type { Activity, OffscreenReply, OffscreenRequest } from "./messages.ts";
import { MODELS, STUDENT_SYSTEM, userMessage, type ModelId } from "./student.ts";

const IDLE_UNLOAD_MS = 10 * 60_000;

// The model shares the GPU with Chrome's drawing of every tab, so while it runs the page cannot paint.
// Two things keep scrolling smooth: no new listing starts until the user has been still for QUIET_MS,
// and the prompt is read in chunks of PREFILL_CHUNK tokens instead of the library's compiled 1024,
// giving Chrome a gap to draw between them. offscreen.html?quiet=&chunk= overrides both, for measurements.
const QUIET_MS = Number(new URLSearchParams(location.search).get("quiet") ?? 400);
const PREFILL_CHUNK = Number(new URLSearchParams(location.search).get("chunk") ?? 256);
let lastActivity = 0;

async function waitForQuiet(): Promise<void> {
  for (let wait = lastActivity + QUIET_MS - Date.now(); wait > 0; wait = lastActivity + QUIET_MS - Date.now()) {
    await new Promise((r) => setTimeout(r, wait));
  }
}

// The weights ship inside the extension (dist/models), so WebLLM's download cache would only copy them a
// second time, and the Cache API refuses chrome-extension:// URLs anyway. Read the bundled files directly.
const bundled = {
  match: (req: RequestInfo | URL) => fetch(req),
  add: async () => {},
  keys: async () => [],
  delete: async () => true,
};
Object.defineProperty(globalThis, "caches", { value: { open: async () => bundled, delete: async () => true } });

let loaded: { id: ModelId; engine: Promise<MLCEngine> } | null = null;
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function engineFor(id: ModelId): Promise<MLCEngine> {
  if (loaded?.id === id) return loaded.engine;
  const previous = loaded;
  const base = prebuiltAppConfig.model_list.find((m) => m.model_id === MODELS[id].base);
  if (!base) throw new Error(`brak bazowego modelu ${MODELS[id].base} w WebLLM`);
  const dir = chrome.runtime.getURL(`models/${id}/resolve/main/`);
  const engine = (async () => {
    if (previous) await (await previous.engine.catch(() => null))?.unload();
    const e = await CreateMLCEngine(id, {
      appConfig: { model_list: [{ ...base, model: dir, model_id: id, model_lib: `${dir}lib.wasm` }] },
    });
    // Not in WebLLM's API (pinned 0.2.89): the chunk size is read from the compiled library, but the
    // prompt is split in JavaScript, and any size up to the compiled one is valid.
    const pipeline = (e as unknown as { loadedModelIdToPipeline?: Map<string, { prefillChunkSize?: number }> }).loadedModelIdToPipeline?.get(id);
    if (pipeline?.prefillChunkSize && PREFILL_CHUNK > 0 && PREFILL_CHUNK < pipeline.prefillChunkSize) pipeline.prefillChunkSize = PREFILL_CHUNK;
    return e;
  })();
  loaded = { id, engine };
  engine.catch(() => loaded?.engine === engine && (loaded = null));
  return engine;
}

async function extract(req: OffscreenRequest): Promise<OffscreenReply> {
  try {
    const engine = await engineFor(req.model);
    await waitForQuiet();
    const r = await engine.chat.completions.create({
      messages: [
        { role: "system", content: STUDENT_SYSTEM },
        { role: "user", content: userMessage(req.listing) },
      ],
      temperature: 0,
      max_tokens: 128,
      ...(MODELS[req.model].thinkingSwitch ? { extra_body: { enable_thinking: false } } : {}),
    });
    return { status: "ok", text: r.choices[0]?.message.content ?? "" };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const l = loaded;
      loaded = null;
      void l?.engine.then((e) => e.unload()).catch(() => {});
    }, IDLE_UNLOAD_MS);
  }
}

chrome.runtime.onMessage.addListener((msg: OffscreenRequest | Activity, _sender, sendResponse) => {
  if (typeof msg !== "object" || msg === null) return false;
  if ("type" in msg && msg.type === "user-activity") {
    lastActivity = Date.now();
    return false;
  }
  if (!("target" in msg) || msg.target !== "offscreen") return false;
  // One generation at a time: the engine is not reentrant.
  const run = queue.then(() => extract(msg));
  queue = run;
  void run.then(sendResponse);
  return true;
});
