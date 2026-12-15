/** Running OpenRouter spend. `since` is the ISO date (YYYY-MM-DD) of the last reset. */
export type Spend = { usd: number; analyzed: number; fromCache: number; since: string };
export type SpendDelta = Pick<Spend, "usd" | "analyzed" | "fromCache">;

const KEY = "spend";
const today = () => new Date().toISOString().slice(0, 10);

export const emptySpend = (): Spend => ({ usd: 0, analyzed: 0, fromCache: 0, since: today() });

export function addSpend(prev: Spend, d: Partial<SpendDelta>): Spend {
  return {
    ...prev,
    usd: prev.usd + (d.usd ?? 0),
    analyzed: prev.analyzed + (d.analyzed ?? 0),
    fromCache: prev.fromCache + (d.fromCache ?? 0),
  };
}

export async function loadSpend(): Promise<Spend> {
  const s = await chrome.storage.local.get({ [KEY]: emptySpend() });
  return s[KEY] as Spend;
}

export const saveSpend = (s: Spend): Promise<void> => chrome.storage.local.set({ [KEY]: s });
export const resetSpend = (): Promise<void> => saveSpend(emptySpend());
export const isSpendChange = (changes: Record<string, unknown>): boolean => KEY in changes;
