import type { Costs, Listing } from "./domain.ts";

/**
 * Listing id + hash of everything the result depends on: the listing text, price,
 * rent field, model (with its commit), and prompt. New weights must not hit a stale entry.
 */
export async function cacheKey(l: Listing, model: string, prompt: string): Promise<string> {
  const input = JSON.stringify([l.title, l.description, l.price, l.rentField, model, prompt]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `costs:${l.id}:${hex.slice(0, 32)}`;
}

export async function getCosts(key: string): Promise<Costs | undefined> {
  return (await chrome.storage.local.get<Record<string, Costs>>(key))[key];
}

export async function putCosts(key: string, costs: Costs): Promise<void> {
  await chrome.storage.local.set({ [key]: costs });
}
