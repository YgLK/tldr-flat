import { cacheKey, getCosts, putCosts } from "./cache.ts";
import { parseModelJson } from "./costs.ts";
import type { Listing } from "./domain.ts";
import type { OffscreenReply, OffscreenRequest, Reply, Request } from "./messages.ts";
import { loadSettings } from "./settings.ts";
import { MODELS, STUDENT_SYSTEM, parseStudent } from "./student.ts";

let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: "Runs the cost-extraction model on WebGPU.",
    })
    .finally(() => (creating = null));
  await creating;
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
    await ensureOffscreen();
    const reply: OffscreenReply = await chrome.runtime.sendMessage({ target: "offscreen", model, listing } satisfies OffscreenRequest);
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
