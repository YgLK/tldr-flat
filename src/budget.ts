import { isOverBudget, plural } from "./badge.ts";

// The budget bar above the results. The list is a CSS grid, so `order` (static/content.css) sends cards over the
// limit to the bottom without moving React's nodes. The limit lives in chrome.storage; every change comes back
// through onChanged, in this tab and in the others.
const MAX_KEY = "maxTotal";
let maxTotal: number | null = null;

/** Records a card's best-known monthly total. */
export function setTotal(card: HTMLElement, total: number): void {
  card.dataset.rrTotal = String(total);
  applyBudget();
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

export function removeBudgetBar(): void {
  document.getElementById("tldrflat-bar")?.remove();
}

export function ensureBudgetBar(): void {
  if (document.getElementById("tldrflat-bar")) return;
  const grid = document.querySelector('[data-testid="listing-grid"]');
  if (!grid) return;
  const bar = document.createElement("div");
  bar.id = "tldrflat-bar";
  bar.innerHTML = `<label for="tldrflat-max">TLDR Flat · maks. koszt miesięczny</label>
    <input id="tldrflat-max" type="number" min="0" step="100" placeholder="bez limitu"><span>zł</span>
    <button type="button">Wyczyść</button><span class="rr-note"></span>`;
  const input = bar.querySelector("input")!;
  const save = (v: number | null) => void chrome.storage.local.set({ [MAX_KEY]: v });
  input.addEventListener("input", () => {
    const n = Math.round(Number(input.value));
    save(n > 0 ? n : null);
  });
  bar.querySelector("button")!.addEventListener("click", () => {
    input.value = "";
    save(null);
  });
  grid.before(bar);
  setMax(maxTotal);
}

function setMax(v: unknown): void {
  maxTotal = typeof v === "number" ? v : null;
  const input = document.getElementById("tldrflat-max") as HTMLInputElement | null;
  if (input && document.activeElement !== input) input.value = maxTotal === null ? "" : String(maxTotal);
  applyBudget();
}

void chrome.storage.local.get(MAX_KEY).then((s) => setMax(s[MAX_KEY]));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && MAX_KEY in changes) setMax(changes[MAX_KEY]?.newValue);
});
