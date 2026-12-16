import { DEFAULT_MODEL, isModelId, type ModelId } from "./student.ts";

export type Settings = { model: ModelId };

export async function loadSettings(): Promise<Settings> {
  const s = await chrome.storage.local.get({ model: DEFAULT_MODEL });
  return { model: isModelId(s.model) ? s.model : DEFAULT_MODEL };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ model: s.model });
}
