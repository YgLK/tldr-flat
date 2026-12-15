import { DEFAULT_MODEL } from "./openrouter.ts";

export type Settings = { apiKey: string; model: string };

export async function loadSettings(): Promise<Settings> {
  const s = await chrome.storage.local.get({ apiKey: "", model: DEFAULT_MODEL });
  return { apiKey: String(s.apiKey).trim(), model: String(s.model).trim() || DEFAULT_MODEL };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ apiKey: s.apiKey.trim(), model: s.model.trim() });
}
