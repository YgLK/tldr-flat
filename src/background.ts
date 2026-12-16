import { cacheKey, getCosts, putCosts } from "./cache.ts";
import { parseModelJson } from "./costs.ts";
import type { Listing } from "./domain.ts";
import type { OffscreenReply, OffscreenRequest, Reply, Request } from "./messages.ts";
import { loadSettings } from "./settings.ts";
import { MODELS, STUDENT_SYSTEM, parseStudent } from "./student.ts";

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
async function askModel(req: OffscreenRequest): Promise<OffscreenReply> {
  for (let attempt = 0; ; attempt++) {
    await ensureOffscreen();
    try {
      return await chrome.runtime.sendMessage(req);
    } catch (e) {
      if (attempt >= 20 || !String(e).includes("Receiving end does not exist")) throw e;
      ready = null;
      await new Promise((r) => setTimeout(r, 250));
    }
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
    const { model } = await loadSettings();
    const key = await cacheKey(listing, `${model}@${MODELS[model].revision}`, STUDENT_SYSTEM);
    const hit = await getCosts(key);
    if (hit) return { status: "ok", costs: hit };
    const reply = await askModel({ target: "offscreen", model, listing });
    if (reply.status === "error") return reply;
    const costs = parseStudent(parseModelJson(reply.text), listing);
    await putCosts(key, costs);
    return { status: "ok", costs };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

chrome.runtime.onMessage.addListener((msg: Request, _sender, sendResponse) => {
  if (msg?.type !== "extract") return false;
  void track(handle(msg.listing)).then(sendResponse);
  return true;
});
