import type { Listing } from "./domain.ts";

const STATE_RE = /window\.__PRERENDERED_STATE__\s*=\s*("(?:\\.|[^"\\])*")/;

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function cleanDescription(html: string): string {
  return decodeEntities(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => {
  const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const str = (x: unknown): string | null => (typeof x === "string" ? x : null);

/**
 * The czynsz field, or null when it cannot be an admin fee. Across 505 listings
 * the highest real one was 73% of the price; a field at or above the price is a
 * repeated price (1900 of 1900) or a typo (80000 of 2000).
 */
export function usableRentField(field: number | null, price: number): number | null {
  return field !== null && field >= price ? null : field;
}

function parseAd(raw: unknown): Listing | null {
  if (!isObj(raw)) return null;
  const id = raw.id == null ? null : String(raw.id);
  const url = str(raw.url);
  const title = str(raw.title);
  const price = isObj(raw.price) && isObj(raw.price.regularPrice) ? num(raw.price.regularPrice.value) : null;
  const map = isObj(raw.map) ? raw.map : null;
  const lat = map ? num(map.lat) : null;
  const lon = map ? num(map.lon) : null;
  if (!id || !url || title === null || price === null || lat === null || lon === null) return null;

  const params = new Map<string, unknown>();
  if (Array.isArray(raw.params)) {
    for (const p of raw.params) if (isObj(p) && typeof p.key === "string") params.set(p.key, p.normalizedValue);
  }
  return {
    id,
    url,
    title,
    price,
    rentField: usableRentField(num(params.get("rent")), price),
    areaM2: num(params.get("m")),
    rooms: str(params.get("rooms")),
    geo: { lat, lon, exact: map?.show_detailed === true },
    description: cleanDescription(str(raw.description) ?? ""),
  };
}

/**
 * Finds `window.__PRERENDERED_STATE__ = "<json string>"` in the given text (one
 * script's text or a whole page) and returns the listings. Ads that do not fit
 * the Listing shape are dropped. Returns [] when no state is present.
 */
export function parseListings(text: string): Listing[] {
  const m = STATE_RE.exec(text);
  if (!m?.[1]) return [];
  const state: unknown = JSON.parse(JSON.parse(m[1]) as string);
  const ads = isObj(state) && isObj(state.listing) && isObj(state.listing.listing) ? state.listing.listing.ads : null;
  if (!Array.isArray(ads)) return [];
  return ads.flatMap((a) => parseAd(a) ?? []);
}
