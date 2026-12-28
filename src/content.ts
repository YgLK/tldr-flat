import { describeCosts, describeFallback, describePending, knownTotal, tipText, type TipLine } from "./badge.ts";
import { ensureBudgetBar, removeBudgetBar, setTotal } from "./budget.ts";
import { monthlyTotal } from "./costs.ts";
import { describeLease, leaseTerms } from "./lease.ts";
import type { Costs, Listing } from "./domain.ts";
import { messageOf, type Activity, type Reply, type Request } from "./messages.ts";
import { parseListings } from "./olx-state.ts";
import { ruleCosts } from "./rules.ts";
import { ACTIVE_KEY, loadSettings } from "./settings.ts";
import type { ModelId } from "./student.ts";
import { hideTip, showTip } from "./tooltip.ts";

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
const COLORS = {
  ok: "background:#0a7a3e;color:#fff;",
  partial: "background:#fff4d6;color:#7a4d00;box-shadow:inset 0 0 0 1px #e3b341;",
  grey: "background:#e4e6e8;color:#666;",
};

const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:12px;height:12px;margin-left:4px;vertical-align:-1px;fill:currentColor;"><path d="M13.5 1.5 3.5 14H11l-1.5 8.5L20.5 10H13z"></path></svg>';

/** Puts the badge under the price and records the card's best-known monthly total for the budget filter. */
function place(card: Element, badge: HTMLElement, total: number) {
  card.querySelector("[data-tldrflat]")?.remove();
  const price = card.querySelector('[data-testid="ad-price"]');
  (price ?? card).append(badge);
  setTotal(card as HTMLElement, total);
}

function makeBadge(text: string, lines: TipLine[], color: keyof typeof COLORS): HTMLElement {
  const wrap = document.createElement("span");
  wrap.dataset.tldrflat = "";
  wrap.style.cssText = WRAP;
  const pill = document.createElement("span");
  pill.style.cssText = STYLE + COLORS[color];
  pill.setAttribute("aria-label", `${text}. ${tipText(lines)}`);
  pill.addEventListener("mouseenter", (e) => showTip(pill, lines, e.altKey));
  pill.addEventListener("mouseleave", hideTip);
  // The ⚡ emoji is yellow and vanishes on the yellow "od" pill; draw it in the pill's own text colour instead.
  const metered = text.endsWith(" ⚡");
  pill.textContent = metered ? text.slice(0, -2) : text;
  if (metered) pill.insertAdjacentHTML("beforeend", BOLT);
  wrap.append(pill);
  return wrap;
}

/** Adds rule-based facts (lease length) under the cost breakdown. */
function withFacts(lines: TipLine[], l: Listing): TipLine[] {
  const lease = describeLease(leaseTerms(`${l.title} ${l.description}`));
  return lease ? [...lines, { kind: "heading", text: "Umowa" }, { kind: "note", text: lease }] : lines;
}

// The model that is switched on, or null when the rules decide alone. A change on the options page replaces the
// promise, and show() compares promises to drop answers to listings sent before the change.
const loadActive = (): Promise<ModelId | null> => loadSettings().then((s) => s.active, () => null);
let active = loadActive();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(ACTIVE_KEY in changes)) return;
  active = loadActive();
  hideTip();
  for (const badge of document.querySelectorAll("[data-tldrflat]")) badge.remove();
  void tick();
});

function showFinal(card: Element, l: Listing, costs: Costs, d = describeCosts(costs)) {
  place(card, makeBadge(d.text, withFacts(d.tip, l), d.tone), monthlyTotal(costs).fixed);
}

/** The rules answer at once. With a model switched on, their answer is a grey preview until the model replies. */
async function show(card: Element, l: Listing) {
  const asked = active;
  const model = await asked;
  if (asked !== active || card.querySelector("[data-tldrflat]")) return;
  const costs = ruleCosts(l);
  if (model === null) return showFinal(card, l, costs);
  const pending = describePending(costs);
  // The budget filter uses OLX's own numbers until the model answers. With the rules' total, a flat could drop to
  // the bottom and then come back up.
  place(card, makeBadge(pending.text, withFacts(pending.tip, l), "grey"), knownTotal(l));
  const reply = await chrome.runtime
    .sendMessage<Request, Reply>({ type: "extract", listing: l })
    .catch((e: unknown): Reply => ({ status: "error", message: messageOf(e) }));
  if (asked !== active) return;
  if (reply.status === "ok") showFinal(card, l, reply.costs);
  else showFinal(card, l, costs, describeFallback(costs, reply.message));
}

// Flat rentals only. The general /nieruchomosci/mieszkania/ page mixes in flats for sale, and the listing state
// does not say which is which, so a monthly cost would land on sale prices.
const LISTING_PATH = "/nieruchomosci/mieszkania/wynajem/";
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
  if (!location.pathname.startsWith(LISTING_PATH)) {
    // Client-side navigation can lead from a rental page to a sale page, where the budget bar does not belong.
    removeBudgetBar();
    return;
  }
  const href = location.href;
  if (loaded?.href !== href) loaded = { href, listings: loadListings(href).catch(() => []) };
  const listings = await loaded.listings;
  if (location.href !== href) return;
  ensureBudgetBar();
  for (const listing of listings) {
    const card = findCard(listing);
    if (card && !card.querySelector("[data-tldrflat]")) void show(card, listing);
  }
}

// Tell the model to hold the next listing while the user scrolls: it shares the GPU that draws this page.
let lastSignal = 0;
const signalActivity = async () => {
  if (Date.now() - lastSignal < 150) return;
  lastSignal = Date.now();
  if ((await active) === null) return;
  chrome.runtime.sendMessage({ type: "user-activity" } satisfies Activity).catch(() => {});
};
for (const ev of ["wheel", "scroll", "touchmove", "keydown"]) addEventListener(ev, signalActivity, { passive: true, capture: true });

// Content scripts cannot see the page's pushState, and React may re-render cards, so poll.
void tick();
setInterval(() => void tick(), 1000);
