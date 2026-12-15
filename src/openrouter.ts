import { parseCosts, parseModelJson } from "./costs.ts";
import type { Costs, Listing } from "./domain.ts";
import { SYSTEM_PROMPT, userMessage } from "./prompt.ts";

export const DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

/** OpenRouter reports the call's price in USD as `usage.cost`; anything else counts as 0. */
export function parseUsd(body: { usage?: { cost?: unknown } }): number {
  const c = body.usage?.cost;
  return typeof c === "number" && Number.isFinite(c) && c >= 0 ? c : 0;
}

export async function extractCosts(
  l: Listing,
  apiKey: string,
  model: string,
): Promise<{ costs: Costs; usd: number }> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userMessage(l) },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as {
    choices?: { message?: { content?: unknown } }[];
    usage?: { cost?: unknown };
  };
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("OpenRouter returned no message content");
  return { costs: parseCosts(parseModelJson(content), l), usd: parseUsd(body) };
}
