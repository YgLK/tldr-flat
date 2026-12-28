import { cacheKey, getCosts, putCosts } from "./cache.ts";
import { toCosts } from "./costs.ts";
import type { Costs, Listing } from "./domain.ts";
import { messageOf, type ModelReply, type ModelRequest, type Reply, type Request } from "./messages.ts";
import { ACTIVE_KEY, loadSettings } from "./settings.ts";
import { MODELS, STUDENT_SYSTEM, parseModelJson, type ModelId } from "./student.ts";

// The model runs in a hidden offscreen page, because Chrome stops a worker after 30 s idle and would drop it.
// One queue runs everything that touches the page: opening it, closing it, and each listing in turn.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

/** The page runs the one model named in its URL, so another model needs another page. */
async function openPage(model: ModelId): Promise<void> {
  const url = chrome.runtime.getURL(`offscreen.html?model=${model}`);
  const [page] = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
  if (page?.documentUrl === url) return;
  if (page) await chrome.offscreen.closeDocument();
  await chrome.offscreen.createDocument({
    url,
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification: "Runs the cost-extraction model on WebGPU.",
  });
}

async function askModel(model: ModelId, listing: Listing): Promise<string> {
  // An extension API call resets the 30 s after which Chrome would stop this worker while it waits.
  const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  try {
    // The page can be closing itself (idle) or still loading (this worker was restarted): try again for up to 5 s.
    for (let attempt = 0; attempt < 20; attempt++) {
      if ((await loadSettings()).active !== model) throw new Error("model wyłączony");
      await openPage(model);
      const reply = await chrome.runtime.sendMessage<ModelRequest, ModelReply | undefined>({ type: "ask-model", listing }).catch((e: unknown) => {
        if (!String(e).includes("Receiving end does not exist")) throw e;
      });
      if (reply?.status === "error") throw new Error(reply.message);
      if (reply) return reply.text;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("strona modelu nie odpowiada");
  } finally {
    clearInterval(keepAlive);
  }
}

async function extract(listing: Listing): Promise<Costs> {
  const { active: model } = await loadSettings();
  if (model === null) throw new Error("model wyłączony");
  const key = await cacheKey(listing, `${model}@${MODELS[model].commit}`, STUDENT_SYSTEM);
  const hit = await getCosts(key);
  if (hit) return hit;
  const costs = toCosts(parseModelJson(await enqueue(() => askModel(model, listing))), listing);
  await putCosts(key, costs);
  return costs;
}

chrome.runtime.onMessage.addListener((msg: Request, _sender, sendResponse: (r: Reply) => void) => {
  if (msg?.type !== "extract") return false;
  extract(msg.listing).then(
    (costs) => sendResponse({ status: "ok", costs }),
    (e: unknown) => sendResponse({ status: "error", message: messageOf(e) }),
  );
  return true;
});

// Switching back to the rules closes the page, if one is open, and frees the GPU memory at once.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[ACTIVE_KEY]?.newValue === null) enqueue(() => chrome.offscreen.closeDocument()).catch(() => {});
});
