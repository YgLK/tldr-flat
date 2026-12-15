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

// The wrapper takes a full line inside OLX's wrapping, right-aligned price block, so the pill sits under the price.
const WRAP = "display:block;width:100%;flex:0 0 100%;text-align:right;margin-top:6px;line-height:0;";
const STYLE = "display:inline-block;box-sizing:border-box;height:22px;padding:0 8px;border-radius:11px;white-space:nowrap;font-family:inherit;font-weight:600;font-size:12px;line-height:22px;vertical-align:top;position:relative;z-index:10;cursor:help;";
const COLORS = { ok: "background:#0a7a3e;color:#fff;", grey: "background:#e4e6e8;color:#666;", error: "background:#fbe3e1;color:#a11;" };

function place(card: Element, badge: HTMLElement) {
  card.querySelector("[data-rentreveal]")?.remove();
  const price = card.querySelector('[data-testid="ad-price"]');
  (price ?? card).append(badge);
}

// One shared tooltip, shown instantly; the native `title` tooltip waits ~1s and can't be sped up.
const TIP = "position:fixed;z-index:2147483647;max-width:420px;padding:8px 10px;border-radius:8px;background:#1f2328;color:#fff;font:13px/1.45 system-ui,sans-serif;white-space:pre-line;box-shadow:0 4px 16px rgba(0,0,0,.25);pointer-events:none;display:none;";
let tip: HTMLElement | null = null;

function showTip(anchor: HTMLElement, text: string) {
  if (!tip) {
    tip = document.createElement("div");
    tip.style.cssText = TIP;
    document.body.append(tip);
    addEventListener("scroll", hideTip, { passive: true, capture: true });
  }
  tip.textContent = text;
  tip.style.display = "block";
  const a = anchor.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  const below = a.bottom + 6 + t.height <= innerHeight;
  tip.style.top = `${below ? a.bottom + 6 : Math.max(6, a.top - 6 - t.height)}px`;
  tip.style.left = `${Math.max(6, Math.min(a.right - t.width, innerWidth - t.width - 6))}px`;
}

function hideTip() {
  if (tip) tip.style.display = "none";
}

function makeBadge(text: string, tooltip: string, color: keyof typeof COLORS): HTMLElement {
  const wrap = document.createElement("span");
  wrap.dataset.rentreveal = "";
  wrap.style.cssText = WRAP;
  const pill = document.createElement("span");
  pill.style.cssText = STYLE + COLORS[color];
  pill.setAttribute("aria-label", `${text}. ${tooltip}`);
  pill.addEventListener("mouseenter", () => showTip(pill, tooltip));
  pill.addEventListener("mouseleave", hideTip);
  pill.textContent = text;
  wrap.append(pill);
  return wrap;
}

function render(card: Element, l: Listing, reply: Reply) {
  if (reply.status === "ok") {
    const d = describeCosts(reply.costs);
    place(card, makeBadge(d.text, d.tooltip, "ok"));
  } else if (reply.status === "no-key") {
    const el = makeBadge("ustaw klucz", "Ustaw klucz OpenRouter w opcjach RentReveal", "grey");
    const pill = el.firstElementChild as HTMLElement;
    pill.style.cursor = "pointer";
    pill.style.textDecoration = "underline";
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
