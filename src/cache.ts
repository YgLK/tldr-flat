import type { Costs, Listing } from "./domain.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";

const DB = "rent-reveal";
const STORE = "costs";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Listing id + hash of everything the result depends on: the listing text, price,
 * rent field, model, and prompt. A changed rule in the prompt must not hit a stale entry.
 */
export async function cacheKey(l: Listing, model: string, prompt: string = SYSTEM_PROMPT): Promise<string> {
  const input = JSON.stringify([l.title, l.description, l.price, l.rentField, model, prompt]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${l.id}:${hex.slice(0, 32)}`;
}

export async function getCosts(key: string): Promise<Costs | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as Costs | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function putCosts(key: string, costs: Costs): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(costs, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
