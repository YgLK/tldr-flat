import { cacheKey, getCosts, putCosts } from "./cache.ts";
import type { Listing } from "./domain.ts";
import { createLimiter } from "./limiter.ts";
import type { Request, Reply } from "./messages.ts";
import { extractCosts } from "./openrouter.ts";
import { loadSettings } from "./settings.ts";

const limit = createLimiter(6);

async function handle(listing: Listing): Promise<Reply> {
  const { apiKey, model } = await loadSettings();
  if (!apiKey) return { status: "no-key" };
  try {
    const key = await cacheKey(listing, model);
    const hit = await getCosts(key);
    if (hit) return { status: "ok", costs: hit };
    const costs = await limit(() => extractCosts(listing, apiKey, model));
    await putCosts(key, costs);
    return { status: "ok", costs };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

chrome.runtime.onMessage.addListener((msg: Request, _sender, sendResponse) => {
  if (msg.type === "open-options") {
    void chrome.runtime.openOptionsPage();
    return false;
  }
  void handle(msg.listing).then(sendResponse);
  return true;
});
