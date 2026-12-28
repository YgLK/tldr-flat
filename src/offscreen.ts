// Hidden extension page that downloads the students and runs them on WebGPU. The background worker creates it when
// a model is first needed and sends it one listing at a time; it keeps the model loaded until it sits idle.
import { MLCEngine, prebuiltAppConfig, type InitProgressReport } from "@mlc-ai/web-llm";
import type { Listing } from "./domain.ts";
import type { Activity, DownloadState, OffscreenReply, OffscreenRequest } from "./messages.ts";
import { MODELS, STUDENT_SYSTEM, userMessage, type ModelId } from "./student.ts";
import { deleteWeights, weightsUrl } from "./weights.ts";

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

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** WebLLM reads the weights from its cache and downloads what is missing. The compiled library ships in the extension. */
function newEngine(id: ModelId, onProgress?: (r: InitProgressReport) => void): MLCEngine {
  const base = prebuiltAppConfig.model_list.find((m) => m.model_id === MODELS[id].base);
  if (!base) throw new Error(`brak bazowego modelu ${MODELS[id].base} w WebLLM`);
  const record = { ...base, model: weightsUrl(id), model_id: id, model_lib: chrome.runtime.getURL(`lib/${id}.wasm`) };
  return new MLCEngine({ appConfig: { model_list: [record] }, ...(onProgress && { initProgressCallback: onProgress }) });
}

// ---- Download ----

const downloads = new Map<ModelId, { engine: MLCEngine; cancelled: boolean }>();
type Without<T, K> = T extends unknown ? Omit<T, K & keyof T> : never;

/** Loads the model once: that downloads every file and proves it runs on this computer before it is switched on. */
async function download(id: ModelId): Promise<void> {
  if (downloads.has(id)) return;
  const report = (s: Without<DownloadState, "type" | "model">) =>
    void chrome.runtime.sendMessage({ type: "download-state", model: id, ...s } as DownloadState).catch(() => {});
  const engine = newEngine(id, ({ progress, text }) =>
    report({ state: "running", phase: text.startsWith("Loading") || text.startsWith("Finish") ? "load" : "download", progress }),
  );
  const job = { engine, cancelled: false };
  downloads.set(id, job);
  report({ state: "running", phase: "download", progress: 0 });
  try {
    await engine.reload(id);
    if (!job.cancelled) report({ state: "done" });
  } catch (e) {
    // Files that did arrive stay in the cache, so the next try picks up from there.
    if (!job.cancelled) report({ state: "error", message: messageOf(e) });
  } finally {
    await engine.unload().catch(() => {});
    if (job.cancelled) {
      await deleteWeights(id);
      report({ state: "cancelled" });
    }
    downloads.delete(id);
  }
}

function cancelDownload(id: ModelId): void {
  const job = downloads.get(id);
  if (!job) return;
  job.cancelled = true;
  void job.engine.unload().catch(() => {}); // aborts the requests in flight
}

// ---- Extraction ----

let loaded: { id: ModelId; engine: Promise<MLCEngine> } | null = null;
/** Undefined until the first change: then every request is for the model that was active when the page was created. */
let active: ModelId | null | undefined;
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | undefined;

async function unload(): Promise<void> {
  const l = loaded;
  loaded = null;
  await l?.engine.then((e) => e.unload()).catch(() => {});
}

function engineFor(id: ModelId): Promise<MLCEngine> {
  if (loaded?.id === id) return loaded.engine;
  const previous = unload();
  const engine = (async () => {
    await previous;
    const e = newEngine(id);
    await e.reload(id);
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

async function extract(model: ModelId, listing: Listing): Promise<OffscreenReply> {
  if (active !== undefined && active !== model) return { status: "error", message: "model wyłączony" };
  clearTimeout(idleTimer);
  try {
    const engine = await engineFor(model);
    await waitForQuiet();
    const r = await engine.chat.completions.create({
      messages: [
        { role: "system", content: STUDENT_SYSTEM },
        { role: "user", content: userMessage(listing) },
      ],
      temperature: 0,
      max_tokens: 128,
      ...(MODELS[model].thinkingSwitch ? { extra_body: { enable_thinking: false } } : {}),
    });
    return { status: "ok", text: r.choices[0]?.message.content ?? "" };
  } catch (e) {
    return { status: "error", message: messageOf(e) };
  } finally {
    idleTimer = setTimeout(() => void unload(), IDLE_UNLOAD_MS);
  }
}

/** One at a time: the engine is not reentrant. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

chrome.runtime.onMessage.addListener((msg: OffscreenRequest | Activity | DownloadState, _sender, sendResponse) => {
  if (typeof msg !== "object" || msg === null) return false;
  if (msg.type === "user-activity") {
    lastActivity = Date.now();
    return false;
  }
  if (!("target" in msg) || msg.target !== "offscreen") return false;
  switch (msg.type) {
    case "extract":
      void enqueue(() => extract(msg.model, msg.listing)).then(sendResponse);
      return true;
    case "download":
      void download(msg.model);
      break;
    case "cancel-download":
      cancelDownload(msg.model);
      break;
    case "active-model":
      active = msg.model;
      void enqueue(async () => {
        if (loaded && loaded.id !== active) await unload();
      });
  }
  sendResponse({ status: "ok", text: "" } satisfies OffscreenReply);
  return false;
});
