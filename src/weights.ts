import { MODELS, type ModelId } from "./student.ts";

const repoUrl = (id: ModelId) => `https://huggingface.co/${MODELS[id].repo}/`;

/** The model's files on Hugging Face, pinned to a commit so a later push to the repository changes nothing here. */
export const weightsUrl = (id: ModelId) => `${repoUrl(id)}resolve/${MODELS[id].commit}/`;

/**
 * Deletes a model's files. WebLLM downloads them and keeps them in the Cache API under "webllm/…", keyed by URL.
 * `keepCurrent` spares the pinned commit and removes only what older versions of the extension left behind.
 */
export async function deleteWeights(id: ModelId, { keepCurrent = false } = {}): Promise<void> {
  for (const name of await caches.keys()) {
    if (!name.startsWith("webllm/")) continue;
    const cache = await caches.open(name);
    for (const { url } of await cache.keys()) {
      if (url.startsWith(repoUrl(id)) && !(keepCurrent && url.startsWith(weightsUrl(id)))) await cache.delete(url);
    }
  }
}
