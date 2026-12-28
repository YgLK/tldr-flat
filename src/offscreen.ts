// Hidden extension page that runs one model on WebGPU, the one named in its URL. The background opens it for the
// first listing and sends one listing at a time; the page closes itself, and frees the GPU, when it sits idle.
import { CreateMLCEngine, prebuiltAppConfig, type MLCEngine } from "@mlc-ai/web-llm";
import type { Listing } from "./domain.ts";
import { messageOf, type Activity, type ModelReply, type ModelRequest } from "./messages.ts";
import { MODELS, STUDENT_SYSTEM, userMessage, type ModelId } from "./student.ts";
import { weightsUrl } from "./weights.ts";

const IDLE_CLOSE_MS = 10 * 60_000;

// The model shares the GPU with Chrome's drawing of every tab, so while it runs the page cannot paint.
// Two things keep scrolling smooth: no new listing starts until the user has been still for QUIET_MS,
// and the prompt is read in chunks of PREFILL_CHUNK tokens instead of the library's compiled 1024,
// giving Chrome a gap to draw between them.
const QUIET_MS = 400;
const PREFILL_CHUNK = 256;
let lastActivity = 0;

async function waitForQuiet(): Promise<void> {
  for (let wait = lastActivity + QUIET_MS - Date.now(); wait > 0; wait = lastActivity + QUIET_MS - Date.now()) {
    await new Promise((r) => setTimeout(r, wait));
  }
}

const id = new URLSearchParams(location.search).get("model") as ModelId;
const model = MODELS[id];

/** WebLLM reads the weights from its cache (src/weights.ts); the compiled library ships in the extension. */
async function load(): Promise<MLCEngine> {
  const base = prebuiltAppConfig.model_list.find((m) => m.model_id === model.base);
  if (!base) throw new Error(`brak bazowego modelu ${model.base} w WebLLM`);
  const record = { ...base, model: weightsUrl(id), model_id: id, model_lib: chrome.runtime.getURL(`lib/${id}.wasm`) };
  const engine = await CreateMLCEngine(id, { appConfig: { model_list: [record] } });
  // Not in WebLLM's API (pinned 0.2.89): the chunk size is read from the compiled library, but the
  // prompt is split in JavaScript, and any size up to the compiled one is valid.
  const pipeline = (engine as unknown as { loadedModelIdToPipeline?: Map<string, { prefillChunkSize?: number }> }).loadedModelIdToPipeline?.get(id);
  if (pipeline?.prefillChunkSize && PREFILL_CHUNK < pipeline.prefillChunkSize) pipeline.prefillChunkSize = PREFILL_CHUNK;
  return engine;
}

let engine: Promise<MLCEngine> | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

async function ask(listing: Listing): Promise<string> {
  clearTimeout(idle);
  try {
    engine ??= load();
    const e = await engine.catch((err: unknown) => {
      engine = undefined; // the next listing tries again
      throw err;
    });
    await waitForQuiet();
    const r = await e.chat.completions.create({
      messages: [
        { role: "system", content: STUDENT_SYSTEM },
        { role: "user", content: userMessage(listing) },
      ],
      temperature: 0,
      max_tokens: 128,
      ...(model.thinkingSwitch ? { extra_body: { enable_thinking: false } } : {}),
    });
    return r.choices[0]?.message.content ?? "";
  } finally {
    idle = setTimeout(() => window.close(), IDLE_CLOSE_MS);
  }
}

chrome.runtime.onMessage.addListener((msg: ModelRequest | Activity, _sender, sendResponse: (r: ModelReply) => void) => {
  if (msg?.type === "user-activity") lastActivity = Date.now();
  if (msg?.type !== "ask-model") return false;
  ask(msg.listing).then(
    (text) => sendResponse({ status: "ok", text }),
    (e: unknown) => sendResponse({ status: "error", message: messageOf(e) }),
  );
  return true;
});
