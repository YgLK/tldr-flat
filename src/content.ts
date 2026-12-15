import { describeCosts, describePending, formatPln, isOverBudget, knownTotal, plural } from "./badge.ts";
import { monthlyTotal } from "./costs.ts";
import { describeLease, leaseTerms } from "./lease.ts";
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

/** Puts the badge under the price and records the card's best-known monthly total for the budget filter. */
function place(card: Element, badge: HTMLElement, total: number) {
  card.querySelector("[data-rentreveal]")?.remove();
  const price = card.querySelector('[data-testid="ad-price"]');
  (price ?? card).append(badge);
  (card as HTMLElement).dataset.rrTotal = String(total);
  applyBudget();
}

// Budget filter. The results list is a CSS grid, so `order` sends cards to the bottom without moving React's nodes.
const MAX_KEY = "maxTotal";
let maxTotal: number | null = null;
const BUDGET_CSS = `
[data-rr-over]{order:1;opacity:.4;filter:grayscale(1);transition:opacity .15s}
[data-rr-over]:hover{opacity:.85}
#rentreveal-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 16px;padding:12px 16px;border-radius:8px;background:#fff;font:14px system-ui,sans-serif;color:#002f34}
#rentreveal-bar input{width:110px;padding:6px 8px;border:1px solid #c3cbcd;border-radius:6px;font:inherit}
#rentreveal-bar button{padding:6px 10px;border:1px solid #c3cbcd;border-radius:6px;background:#fff;font:inherit;cursor:pointer}
#rentreveal-bar .rr-note{color:#607d80}`;

function applyBudget() {
  let over = 0;
  for (const card of document.querySelectorAll<HTMLElement>('[data-testid="l-card"][data-rr-total]')) {
    const isOver = isOverBudget(Number(card.dataset.rrTotal), maxTotal);
    card.toggleAttribute("data-rr-over", isOver);
    if (isOver) over++;
  }
  const note = document.querySelector("#rentreveal-bar .rr-note");
  if (note) {
    note.textContent =
      maxTotal === null
        ? "Wpisz limit, a droższe mieszkania trafią na dół listy."
        : over === 0
          ? "Wszystkie mieszkania mieszczą się w limicie."
          : `${over} ${plural(over, "ogłoszenie", "ogłoszenia", "ogłoszeń")} powyżej limitu przeniesiono na dół.`;
  }
}

function ensureBar() {
  if (document.getElementById("rentreveal-bar")) return;
  const grid = document.querySelector('[data-testid="listing-grid"]');
  if (!grid) return;
  if (!document.getElementById("rentreveal-style")) {
    const style = document.createElement("style");
    style.id = "rentreveal-style";
    style.textContent = BUDGET_CSS;
    document.head.append(style);
  }
  const bar = document.createElement("div");
  bar.id = "rentreveal-bar";
  const label = document.createElement("label");
  label.textContent = "RentReveal · maks. koszt miesięczny";
  label.htmlFor = "rentreveal-max";
  const input = document.createElement("input");
  input.id = "rentreveal-max";
  input.type = "number";
  input.min = "0";
  input.step = "100";
  input.placeholder = "bez limitu";
  input.value = maxTotal === null ? "" : String(maxTotal);
  const unit = document.createElement("span");
  unit.textContent = "zł";
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "Wyczyść";
  const note = document.createElement("span");
  note.className = "rr-note";
  const save = (v: number | null) => {
    maxTotal = v;
    void chrome.storage.local.set({ [MAX_KEY]: v });
    applyBudget();
  };
  input.addEventListener("input", () => {
    const n = Number(input.value);
    save(input.value.trim() === "" || !Number.isFinite(n) || n <= 0 ? null : Math.round(n));
  });
  clear.addEventListener("click", () => {
    input.value = "";
    save(null);
  });
  bar.append(label, input, unit, clear, note);
  grid.before(bar);
  applyBudget();
}

void chrome.storage.local.get(MAX_KEY).then((s) => {
  maxTotal = typeof s[MAX_KEY] === "number" ? s[MAX_KEY] : null;
  const input = document.getElementById("rentreveal-max") as HTMLInputElement | null;
  if (input) input.value = maxTotal === null ? "" : String(maxTotal);
  applyBudget();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(MAX_KEY in changes)) return;
  const v = changes[MAX_KEY].newValue;
  maxTotal = typeof v === "number" ? v : null;
  const input = document.getElementById("rentreveal-max") as HTMLInputElement | null;
  if (input && document.activeElement !== input) input.value = maxTotal === null ? "" : String(maxTotal);
  applyBudget();
});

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

/** Adds rule-based facts (lease length) under the cost breakdown. */
function withFacts(tooltip: string, l: Listing): string {
  const lease = describeLease(leaseTerms(`${l.title} ${l.description}`));
  return lease ? `${tooltip}\n\n${lease}` : tooltip;
}

function render(card: Element, l: Listing, reply: Reply) {
  if (reply.status === "ok") {
    const d = describeCosts(reply.costs);
    place(card, makeBadge(d.text, withFacts(d.tooltip, l), "ok"), monthlyTotal(reply.costs).fixed);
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
    place(card, el, knownTotal(l));
  } else {
    place(card, makeBadge(`${formatPln(l.price)} ?`, `Błąd: ${reply.message}`, "error"), knownTotal(l));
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
  ensureBar();
  for (const listing of listings) {
    const card = findCard(listing);
    if (!card || card.querySelector("[data-rentreveal]")) continue;
    const pending = describePending(listing);
    place(card, makeBadge(pending.text, withFacts(pending.tooltip, listing), "grey"), knownTotal(listing));
    chrome.runtime
      .sendMessage({ type: "extract", listing } satisfies Request)
      .then((reply: Reply) => render(card, listing, reply))
      .catch(() => {});
  }
}

// Content scripts cannot see the page's pushState, and React may re-render cards, so poll.
void tick();
setInterval(() => void tick(), 1000);
