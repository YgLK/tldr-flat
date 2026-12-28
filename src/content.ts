import { describeCosts, describeFallback, describePending, isOverBudget, knownTotal, plural, tipText, type TipLine } from "./badge.ts";
import { monthlyTotal } from "./costs.ts";
import { describeLease, leaseTerms } from "./lease.ts";
import type { Costs, Listing } from "./domain.ts";
import type { Activity, Reply, Request } from "./messages.ts";
import { parseListings } from "./olx-state.ts";
import { ruleCosts } from "./rules.ts";
import { ACTIVE_KEY, loadSettings } from "./settings.ts";
import type { ModelId } from "./student.ts";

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

/** Puts the badge under the price and records the card's best-known monthly total for the budget filter. */
function place(card: Element, badge: HTMLElement, total: number) {
  card.querySelector("[data-tldrflat]")?.remove();
  const price = card.querySelector('[data-testid="ad-price"]');
  (price ?? card).append(badge);
  (card as HTMLElement).dataset.rrTotal = String(total);
  applyBudget();
}

// Budget filter. The results list is a CSS grid, so `order` sends cards to the bottom without moving React's nodes.
const MAX_KEY = "maxTotal";
let maxTotal: number | null = null;
const PAGE_CSS = `
[data-rr-over]{order:1;opacity:.4;filter:grayscale(1);transition:opacity .15s}
[data-rr-over]:hover{opacity:.85}
#tldrflat-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 16px;padding:12px 16px;border-radius:8px;background:#fff;font:14px system-ui,sans-serif;color:#002f34}
#tldrflat-bar input{width:110px;padding:6px 8px;border:1px solid #c3cbcd;border-radius:6px;font:inherit}
#tldrflat-bar button{padding:6px 10px;border:1px solid #c3cbcd;border-radius:6px;background:#fff;font:inherit;cursor:pointer}
#tldrflat-bar .rr-note{color:#607d80}
#tldrflat-tip{position:fixed;z-index:2147483647;width:max-content;min-width:240px;max-width:340px;padding:10px 12px;border-radius:8px;background:#1f2328;color:#fff;font:13px/1.45 system-ui,sans-serif;text-align:left;box-shadow:0 4px 16px rgba(0,0,0,.25);pointer-events:none;display:none}
#tldrflat-tip .h{font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;color:#9198a1;margin:8px 0 2px}
#tldrflat-tip .h:first-child{margin-top:0}
#tldrflat-tip .r{display:flex;justify-content:space-between;gap:16px}
#tldrflat-tip .r>:last-child{font-variant-numeric:tabular-nums;white-space:nowrap}
#tldrflat-tip .t{font-weight:700;border-top:1px solid #3d444d;margin-top:6px;padding-top:6px}
#tldrflat-tip .w{color:#e3b341}
#tldrflat-tip .n.w{font-size:11.5px}
#tldrflat-tip .s{font-size:11.5px;font-style:italic;color:#9198a1;margin-bottom:4px}`;

function ensureStyle() {
  if (document.getElementById("tldrflat-style")) return;
  const style = document.createElement("style");
  style.id = "tldrflat-style";
  style.textContent = PAGE_CSS;
  document.head.append(style);
}

function applyBudget() {
  let over = 0;
  for (const card of document.querySelectorAll<HTMLElement>('[data-testid="l-card"][data-rr-total]')) {
    const isOver = isOverBudget(Number(card.dataset.rrTotal), maxTotal);
    card.toggleAttribute("data-rr-over", isOver);
    if (isOver) over++;
  }
  const note = document.querySelector("#tldrflat-bar .rr-note");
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
  if (document.getElementById("tldrflat-bar")) return;
  const grid = document.querySelector('[data-testid="listing-grid"]');
  if (!grid) return;
  ensureStyle();
  const bar = document.createElement("div");
  bar.id = "tldrflat-bar";
  const label = document.createElement("label");
  label.textContent = "TLDR Flat · maks. koszt miesięczny";
  label.htmlFor = "tldrflat-max";
  const input = document.createElement("input");
  input.id = "tldrflat-max";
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
  const input = document.getElementById("tldrflat-max") as HTMLInputElement | null;
  if (input) input.value = maxTotal === null ? "" : String(maxTotal);
  applyBudget();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(MAX_KEY in changes)) return;
  const v = changes[MAX_KEY].newValue;
  maxTotal = typeof v === "number" ? v : null;
  const input = document.getElementById("tldrflat-max") as HTMLInputElement | null;
  if (input && document.activeElement !== input) input.value = maxTotal === null ? "" : String(maxTotal);
  applyBudget();
});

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

function showTip(anchor: HTMLElement, lines: TipLine[], withSources: boolean) {
  ensureStyle();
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

function hideTip() {
  if (tip) tip.style.display = "none";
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
  if (metered) pill.append(boltIcon());
  wrap.append(pill);
  return wrap;
}

function boltIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "width:12px;height:12px;margin-left:4px;vertical-align:-1px;fill:currentColor;";
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M13.5 1.5 3.5 14H11l-1.5 8.5L20.5 10H13z");
  svg.append(path);
  return svg;
}

/** Adds rule-based facts (lease length) under the cost breakdown. */
function withFacts(lines: TipLine[], l: Listing): TipLine[] {
  const lease = describeLease(leaseTerms(`${l.title} ${l.description}`));
  return lease ? [...lines, { kind: "heading", text: "Umowa" }, { kind: "note", text: lease }] : lines;
}

// Null: the rules decide alone. Replaced when the user picks another extractor on the options page, so an answer
// to a listing sent before that can be told apart by the promise it was sent under.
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
  // OLX's own numbers until the model answers: a flat the rules put over the budget must not come back up later.
  place(card, makeBadge(pending.text, withFacts(pending.tip, l), "grey"), knownTotal(l));
  const reply = await chrome.runtime
    .sendMessage<Request, Reply>({ type: "extract", listing: l })
    .catch((e: unknown): Reply => ({ status: "error", message: e instanceof Error ? e.message : String(e) }));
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
    // Client-side navigation can leave a rental page for a sale page; take the budget bar along.
    document.getElementById("tldrflat-bar")?.remove();
    return;
  }
  const href = location.href;
  if (loaded?.href !== href) loaded = { href, listings: loadListings(href).catch(() => []) };
  const listings = await loaded.listings;
  if (location.href !== href) return;
  ensureBar();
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
