import { FIELD_QUOTE, PRICE_QUOTE, type Amount, type Costs, type Listing } from "./domain.ts";

/**
 * The fine-tuned students the extension can run in the browser (docs/fine-tuning-results.md), once the user
 * downloads one on the options page. The weights come from `repo` on Hugging Face at `commit`, which is also part
 * of the cache key. `base` is the prebuilt WebLLM model whose compiled library (wasm) each one reuses; the build
 * copies it to dist/lib/<id>.wasm, because an extension may not download code.
 */
export const MODELS = {
  "lfm2.5-1.2b": {
    label: "LFM2.5 1.2B",
    repo: "YgLK100/tldr-flat-lfm2.5-1.2b-q4f16_1-MLC",
    commit: "fb1a2b4c3543ae0c9a72a81f3a29bd4c159e1667",
    megabytes: 663,
    base: "LFM2.5-1.2B-Instruct-q4f16_1-MLC",
    // LFM has no thinking switch; sending Qwen's breaks its answers.
    thinkingSwitch: false,
  },
  "qwen3-1.7b": {
    label: "Qwen3 1.7B",
    repo: "YgLK100/tldr-flat-qwen3-1.7b-q4f16_1-MLC",
    commit: "4deda926d089dce97430a9b3bd9363d0a891e96f",
    megabytes: 984,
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

const digitsOnly = (s: string) => s.replace(/[\s  .,]/g, "");

/**
 * Whether the listing contains an amount (amount_found in build_dataset.py, the check behind the
 * "grounded" score). `multipleOf` also accepts multiples of it, for a deposit of N rents.
 */
export function amountInText(v: number, l: Listing, multipleOf = 0): boolean {
  if (v === Math.round(l.price) || (l.rentField !== null && v === Math.round(l.rentField))) return true;
  const flat = digitsOnly(userMessage(l));
  return flat.includes(String(v)) || flat.includes(String(v - 1)) || (multipleOf > 0 && v % multipleOf === 0);
}

const SEP = "[\\s\\u00a0\\u202f.]?";

/** Matches 1500 as "1500", "1 500" or "1.500", not inside another number. */
function amountRe(v: number): RegExp {
  const s = String(v);
  const head = s.length % 3 || 3;
  const groups = [s.slice(0, head)];
  for (let i = head; i < s.length; i += 3) groups.push(s.slice(i, i + 3));
  return new RegExp(`(?<!\\d[\\s\\u00a0\\u202f.,]?)${groups.join(SEP)}(?!\\d|[\\s\\u00a0\\u202f.]\\d{3}(?!\\d))`);
}

/** A short piece of the listing around the first mention of the amount, for the tooltip. */
export function snippet(v: number, l: Listing, width = 45): string {
  for (const text of [l.description, l.title]) {
    const m = amountRe(v).exec(text);
    if (!m) continue;
    let from = Math.max(0, m.index - width);
    let to = Math.min(text.length, m.index + m[0].length + width);
    if (from > 0) from = text.indexOf(" ", from) + 1 || from;
    const space = text.lastIndexOf(" ", to);
    if (to < text.length && space > m.index + m[0].length) to = space;
    return `${from > 0 ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
  }
  return "";
}

function quoteFor(v: number, l: Listing): string {
  return snippet(v, l) || (v === Math.round(l.price) ? PRICE_QUOTE : l.rentField !== null && v === Math.round(l.rentField) ? FIELD_QUOTE : "");
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const int = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.round(x) : null);

/**
 * Boundary: turns the student's JSON (untrusted) into Costs. An amount the listing does not
 * contain is left out of the total and listed in `unverified`; a rent that is not in the text
 * falls back to the price, an admin fee that is not falls back to unknown (the badge says "od").
 */
export function parseStudent(raw: unknown, l: Listing): Costs {
  if (!isObj(raw)) throw new Error("odpowiedź modelu nie jest obiektem JSON");
  const unverified: number[] = [];
  const amount = (v: number): Amount => ({ pln: v, quote: quoteFor(v, l) });

  const rent = int(raw.rent);
  let base: Amount = { pln: Math.round(l.price), quote: PRICE_QUOTE };
  if (rent !== null && rent !== base.pln) {
    if (amountInText(rent, l)) base = amount(rent);
    else unverified.push(rent);
  }

  let admin: Costs["admin"] = { kind: "unknown" };
  const adminPln = int(raw.admin);
  if (raw.admin_status === "none") admin = { kind: "none" };
  else if (raw.admin_status === "stated" && adminPln !== null) {
    if (amountInText(adminPln, l)) admin = { kind: "stated", amount: amount(adminPln) };
    else unverified.push(adminPln);
  }

  const fixedExtras = (Array.isArray(raw.extras) ? raw.extras : []).flatMap((x) => {
    const v = int(x);
    if (v === null || v === 0) return [];
    if (amountInText(v, l)) return [amount(v)];
    unverified.push(v);
    return [];
  });

  const dep = int(raw.deposit);
  const deposit = dep !== null && dep > 0 && amountInText(dep, l, base.pln) ? amount(dep) : null;

  return { base, admin, fixedExtras, metered: raw.metered === true, deposit, unverified };
}
