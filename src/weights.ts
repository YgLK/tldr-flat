import { MODELS, type ModelId } from "./student.ts";

const repoUrl = (id: ModelId) => `https://huggingface.co/${MODELS[id].repo}/`;

/** The model's files on Hugging Face, pinned to a commit so a later push to the repository changes nothing here. */
export const weightsUrl = (id: ModelId) => `${repoUrl(id)}resolve/${MODELS[id].commit}/`;

/**
 * Downloads a model's files to the caches where WebLLM looks for them. Files already there are skipped, so a new
 * try continues where the last one stopped. `onProgress` gets the share of bytes done, 0 to 1.
 */
export async function downloadWeights(id: ModelId, signal: AbortSignal, onProgress: (share: number) => void): Promise<void> {
  const fetched = async (cacheName: string, file: string): Promise<Response> => {
    const cache = await caches.open(cacheName);
    const url = weightsUrl(id) + file;
    if (!(await cache.match(url))) await cache.add(new Request(url, { signal }));
    return (await cache.match(url))!;
  };
  await fetched("webllm/config", "mlc-chat-config.json");
  await fetched("webllm/model", "tokenizer.json");
  const { records } = (await (await fetched("webllm/model", "tensor-cache.json")).json()) as { records: { dataPath: string; nbytes: number }[] };
  const total = records.reduce((sum, r) => sum + r.nbytes, 0);
  let done = 0;
  for (const r of records) {
    await fetched("webllm/model", r.dataPath);
    onProgress((done += r.nbytes) / total);
  }
}

/** Deletes a model's files. `keepCurrent` removes only what older versions of the extension left behind. */
export async function deleteWeights(id: ModelId, { keepCurrent = false } = {}): Promise<void> {
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const { url } of await cache.keys()) {
      if (url.startsWith(repoUrl(id)) && !(keepCurrent && url.startsWith(weightsUrl(id)))) await cache.delete(url);
    }
  }
}
