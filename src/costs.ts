import type { Costs } from "./domain.ts";

export function monthlyTotal(c: Costs): { fixed: number; adminUnknown: boolean; hasMetered: boolean; hasUnverified: boolean } {
  const fixed =
    c.base.pln +
    (c.admin.kind === "stated" ? c.admin.amount.pln : 0) +
    c.fixedExtras.reduce((s, e) => s + e.pln, 0);
  return {
    fixed: Math.round(fixed),
    adminUnknown: c.admin.kind === "unknown",
    hasMetered: c.metered,
    hasUnverified: c.unverified.length > 0,
  };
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
