import { MODELS, isModelId, type ModelId } from "./student.ts";

// `activeModel` is null or missing for the rules, the default. `downloaded` maps a model to the commit whose
// weights are on disk: after an update with new weights, the old download no longer counts.
export const ACTIVE_KEY = "activeModel";
export const DOWNLOADED_KEY = "downloaded";

export type Settings = { active: ModelId | null; downloaded: ModelId[] };

/** Boundary: turns what chrome.storage holds into Settings. A model that is not downloaded is never active. */
export function readSettings(stored: Record<string, unknown>): Settings {
  const commits = (typeof stored[DOWNLOADED_KEY] === "object" && stored[DOWNLOADED_KEY]) || {};
  const downloaded = Object.entries(commits).flatMap(([id, commit]) => (isModelId(id) && MODELS[id].commit === commit ? [id] : []));
  const active = stored[ACTIVE_KEY];
  return { active: isModelId(active) && downloaded.includes(active) ? active : null, downloaded };
}

export async function loadSettings(): Promise<Settings> {
  return readSettings(await chrome.storage.local.get([ACTIVE_KEY, DOWNLOADED_KEY]));
}

/** Null switches back to the rules. */
export async function setActive(model: ModelId | null): Promise<void> {
  await chrome.storage.local.set({ [ACTIVE_KEY]: model });
}

async function setDownloaded(models: ModelId[], active: ModelId | null): Promise<void> {
  await chrome.storage.local.set({
    [DOWNLOADED_KEY]: Object.fromEntries(models.map((id) => [id, MODELS[id].commit])),
    [ACTIVE_KEY]: active,
  });
}

/** Called once every file is on disk; the user asked for this model, so it takes over from here. */
export async function addDownloaded(model: ModelId): Promise<void> {
  const { downloaded } = await loadSettings();
  await setDownloaded([...downloaded.filter((id) => id !== model), model], model);
}

export async function removeDownloaded(model: ModelId): Promise<void> {
  const { active, downloaded } = await loadSettings();
  await setDownloaded(downloaded.filter((id) => id !== model), active === model ? null : active);
}
