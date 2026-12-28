import type { TipLine } from "./badge.ts";

// One shared tooltip, shown instantly; the native `title` tooltip waits ~1s and can't be sped up.
let tip: HTMLElement | null = null;

function el(tag: "div" | "span", cls: string, text: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

/** Holding Alt while hovering also shows where each amount came from in the listing. */
function tipNodes(lines: TipLine[], withSources: boolean): HTMLElement[] {
  return lines.flatMap((l) => {
    if (l.kind === "heading") return [el("div", "h", l.text)];
    if (l.kind === "note") return [el("div", l.warn ? "n w" : "n", l.text)];
    const r = el("div", l.total ? "r t" : "r", "");
    r.append(el("span", "", l.label), el("span", l.warn ? "w" : "", l.value));
    return withSources && l.source ? [r, el("div", "s", l.source)] : [r];
  });
}

export function showTip(anchor: HTMLElement, lines: TipLine[], withSources: boolean) {
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "tldrflat-tip";
    document.body.append(tip);
    addEventListener("scroll", hideTip, { passive: true, capture: true });
  }
  tip.replaceChildren(...tipNodes(lines, withSources));
  tip.style.display = "block";
  const a = anchor.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  const below = a.bottom + 6 + t.height <= innerHeight;
  tip.style.top = `${below ? a.bottom + 6 : Math.max(6, a.top - 6 - t.height)}px`;
  tip.style.left = `${Math.max(6, Math.min(a.right - t.width, innerWidth - t.width - 6))}px`;
}

export function hideTip() {
  if (tip) tip.style.display = "none";
}
