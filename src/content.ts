import { describeCosts, describePending, formatPln } from "./badge.ts";
import type { Listing } from "./domain.ts";
import type { Reply, Request } from "./messages.ts";
import { parseListings } from "./olx-state.ts";

function findCard(l: Listing): Element | null {
  const byId = document.querySelector(`[data-testid="l-card"][id="${CSS.escape(l.id)}"]`);
  if (byId) return byId;
  const path = new URL(l.url, location.href).pathname;
  const link = [...document.querySelectorAll<HTMLAnchorElement>('[data-testid="l-card"] a[href]')].find(
    (a) => new URL(a.href, location.href).pathname === path,
  );
  return link?.closest('[data-testid="l-card"]') ?? null;
}

const STYLE = "display:inline-block;margin:4px 0 0 8px;padding:2px 8px;border-radius:4px;white-space:nowrap;font:600 13px system-ui,sans-serif;";
const COLORS = { ok: "background:#0a7a3e;color:#fff;", grey: "background:#e4e6e8;color:#666;", error: "background:#fbe3e1;color:#a11;" };

function place(card: Element, badge: HTMLElement) {
  card.querySelector("[data-rentreveal]")?.remove();
  const price = card.querySelector('[data-testid="ad-price"]');
  if (price) price.after(badge);
  else card.append(badge);
}

function makeBadge(text: string, tooltip: string, color: keyof typeof COLORS): HTMLElement {
  const el = document.createElement("span");
  el.dataset.rentreveal = "";
  el.style.cssText = STYLE + COLORS[color];
  el.title = tooltip;
  el.textContent = text;
  return el;
}

function render(card: Element, l: Listing, reply: Reply) {
  if (reply.status === "ok") {
    const d = describeCosts(reply.costs);
    place(card, makeBadge(d.text, d.tooltip, "ok"));
  } else if (reply.status === "no-key") {
    const el = makeBadge("set key", "Ustaw klucz OpenRouter w opcjach RentReveal", "grey");
    el.style.cursor = "pointer";
    el.style.textDecoration = "underline";
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void chrome.runtime.sendMessage({ type: "open-options" } satisfies Request);
    });
    place(card, el);
  } else {
    place(card, makeBadge(`${formatPln(l.price)} ?`, `Błąd: ${reply.message}`, "error"));
  }
}

function main() {
  const script = [...document.scripts].find((s) => s.textContent?.includes("__PRERENDERED_STATE__"));
  if (!script?.textContent) return;
  for (const listing of parseListings(script.textContent)) {
    const card = findCard(listing);
    if (!card) continue;
    const pending = describePending(listing);
    place(card, makeBadge(pending.text, pending.tooltip, "grey"));
    chrome.runtime
      .sendMessage({ type: "extract", listing } satisfies Request)
      .then((reply: Reply) => render(card, listing, reply))
      .catch(() => {});
  }
}

main();
