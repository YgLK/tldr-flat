import type { Listing } from "./domain.ts";

/**
 * The fine-tuned students the extension can run in the browser (docs/fine-tuning-results.md), once the user
 * downloads one on the options page. The weights come from `repo` on Hugging Face at `commit`, which is also part
 * of the cache key. `base` is the prebuilt WebLLM model whose compiled library (wasm) each one reuses; the build
 * copies it to dist/lib/<id>.wasm, because an extension may not download code.
 */
export const MODELS = {
  "lfm2.5-1.2b": {
    repo: "YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC",
    commit: "fb1a2b4c3543ae0c9a72a81f3a29bd4c159e1667",
    base: "LFM2.5-1.2B-Instruct-q4f16_1-MLC",
    // LFM has no thinking switch; sending Qwen's breaks its answers.
    thinkingSwitch: false,
  },
  "qwen3-1.7b": {
    repo: "YgLK100/tldr-flat-qwen3-1.7b-q4f16_1-MLC",
    commit: "4deda926d089dce97430a9b3bd9363d0a891e96f",
    base: "Qwen3-1.7B-q4f16_1-MLC",
    // Trained with the chat template's empty <think></think> block (enable_thinking=False).
    thinkingSwitch: true,
  },
} as const;

export type ModelId = keyof typeof MODELS;
export const isModelId = (x: unknown): x is ModelId => typeof x === "string" && Object.hasOwn(MODELS, x);

/** The system prompt the students were trained on (STUDENT_SYSTEM in research/train/build_dataset.py). Do not edit. */
export const STUDENT_SYSTEM =
  "Extract monthly rental costs and deposit from a Polish OLX flat listing. " +
  'Return ONLY JSON: {"rent":int,"admin_status":"stated"|"none"|"unknown",' +
  '"admin":int,"extras":[int,...],"metered":bool,"deposit":int|null}.';

/** The user message the students were trained on (format_user_message in build_dataset.py matches it byte for byte). */
export function userMessage(l: Listing): string {
  return `TITLE: ${l.title}\nPRICE: ${l.price} zł\nFIELD czynsz (dodatkowo): ${l.rentField}\nDESCRIPTION:\n${l.description}`;
}

/**
 * The model's JSON answer, as research/train/eval_student.py reads it: without Qwen's (empty) <think> block,
 * a code fence, or prose around the object.
 */
export function parseModelJson(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  t = t.replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
  if (!t.startsWith("{")) {
    const start = t.indexOf("{"), end = t.lastIndexOf("}");
    if (start !== -1 && end > start) t = t.slice(start, end + 1);
  }
  return JSON.parse(t);
}
