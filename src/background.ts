import { cacheKey, getCosts, putCosts } from "./cache.ts";
import { parseModelJson } from "./costs.ts";
import type { Listing } from "./domain.ts";
import type { DownloadState, OffscreenReply, OffscreenRequest, Reply, Request } from "./messages.ts";
import { ACTIVE_KEY, addDownloaded, loadSettings } from "./settings.ts";
import { MODELS, STUDENT_SYSTEM, parseStudent, type ModelId } from "./student.ts";
import { deleteWeights } from "./weights.ts";

// Every listing awaits the same creation: hasDocument() turns true as soon as creation starts, before the
// page's script has registered its listener, so checking it per listing let messages reach no one.
let ready: Promise<void> | null = null;

function ensureOffscreen(): Promise<void> {
  ready ??= (async () => {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: "Runs the cost-extraction model on WebGPU.",
    });
  })().catch((e: unknown) => {
    ready = null;
    throw e;
  });
  return ready;
}

/** The page may still be loading (a worker restarted during its creation) or gone: check again and retry for up to 5 s. */
async function askOffscreen(req: OffscreenRequest): Promise<OffscreenReply> {
  for (let attempt = 0; ; attempt++) {
    // A listing still on its way when the user deletes the model must not make WebLLM download it again.
    if (req.type === "extract" && (await loadSettings()).active !== req.model) throw new Error("model wyłączony");
    await ensureOffscreen();
    const reply = await chrome.runtime.sendMessage<OffscreenRequest, OffscreenReply | undefined>(req).catch((e: unknown) => {
      if (!String(e).includes("Receiving end does not exist")) throw e;
    });
    // Also undefined when only an open options page heard the message.
    if (reply) return reply;
    if (attempt >= 20) throw new Error("strona modelu nie odpowiada");
    ready = null;
    await new Promise((r) => setTimeout(r, 250));
  }
}

// A worker that only waits on the offscreen page can be stopped after 30 s idle; an extension API call resets that.
let inFlight = 0;
let keepAlive: ReturnType<typeof setInterval> | undefined;
function track<T>(p: Promise<T>): Promise<T> {
  if (inFlight++ === 0) keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  return p.finally(() => --inFlight === 0 && clearInterval(keepAlive));
}

async function handle(listing: Listing): Promise<Reply> {
  try {
    const { active: model } = await loadSettings();
    if (model === null) throw new Error("model wyłączony");
    const key = await cacheKey(listing, `${model}@${MODELS[model].commit}`, STUDENT_SYSTEM);
    const hit = await getCosts(key);
    if (hit) return { status: "ok", costs: hit };
    const reply = await askOffscreen({ target: "offscreen", type: "extract", model, listing });
    if (reply.status === "error") return reply;
    const costs = parseStudent(parseModelJson(reply.text), listing);
    await putCosts(key, costs);
    return { status: "ok", costs };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

const reportFailure = (model: ModelId) => (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  void chrome.runtime.sendMessage({ type: "download-state", model, state: "error", message } satisfies DownloadState).catch(() => {});
};

chrome.runtime.onMessage.addListener((msg: Request | DownloadState, _sender, sendResponse) => {
  if (msg?.type === "extract") {
    void track(handle(msg.listing)).then(sendResponse);
    return true;
  }
  // The download runs in the offscreen page and reports back by message, so it outlives both the options page
  // and this worker, which Chrome stops after 5 minutes on one request.
  if (msg?.type === "download") {
    askOffscreen({ target: "offscreen", type: "download", model: msg.model }).catch(reportFailure(msg.model));
  } else if (msg?.type === "download-state" && msg.state === "done") {
    void track(addDownloaded(msg.model).then(() => deleteWeights(msg.model, { keepCurrent: true })));
  }
  return false;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(ACTIVE_KEY in changes)) return;
  void loadSettings().then(({ active }) =>
    // No offscreen page means no work to drop.
    chrome.runtime.sendMessage({ target: "offscreen", type: "active-model", model: active } satisfies OffscreenRequest).catch(() => {}),
  );
});
