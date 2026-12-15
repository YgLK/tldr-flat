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

const LISTING_PATH = "/nieruchomosci/mieszkania/";
const startHref = location.href;
let loaded: { href: string; listings: Promise<Listing[]> } | null = null;

/** The inline state describes the URL the page was loaded at; after client-side navigation, or when OLX did not inline it, fetch the page. */
async function loadListings(href: string): Promise<Listing[]> {
  const inline = href === startHref ? [...document.scripts].find((s) => s.textContent?.includes("__PRERENDERED_STATE__")) : undefined;
  if (inline?.textContent) return parseListings(inline.textContent);
  const res = await fetch(href, { credentials: "include" });
  return res.ok ? parseListings(await res.text()) : [];
}

async function tick() {
  if (!location.pathname.startsWith(LISTING_PATH)) return;
  const href = location.href;
  if (loaded?.href !== href) loaded = { href, listings: loadListings(href).catch(() => []) };
  const listings = await loaded.listings;
  if (location.href !== href) return;
  for (const listing of listings) {
    const card = findCard(listing);
    if (!card || card.querySelector("[data-rentreveal]")) continue;
    const pending = describePending(listing);
    place(card, makeBadge(pending.text, pending.tooltip, "grey"));
    chrome.runtime
      .sendMessage({ type: "extract", listing } satisfies Request)
      .then((reply: Reply) => render(card, listing, reply))
      .catch(() => {});
  }
}

// Content scripts cannot see the page's pushState, and React may re-render cards, so poll.
void tick();
setInterval(() => void tick(), 1000);
