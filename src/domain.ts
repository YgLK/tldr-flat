/** quote is a snippet of the listing text around the amount, a sentinel ("FIELD" / "PRICE"), or "" when none was found. */
export type Amount = { pln: number; quote: string };

export type Fee = { kind: "stated"; amount: Amount } | { kind: "none" } | { kind: "unknown" };

export type Listing = {
  id: string;
  url: string;
  title: string;
  price: number;
  rentField: number | null;
  areaM2: number | null;
  rooms: string | null;
  geo: { lat: number; lon: number; exact: boolean };
  /** Plain text: tags stripped, entities decoded, whitespace collapsed. */
  description: string;
};

export type Costs = {
  base: Amount;
  admin: Fee;
  fixedExtras: Amount[];
  /** Some utilities are billed by usage on top of the fixed total. */
  metered: boolean;
  /** One-time; never part of the monthly total. */
  deposit: Amount | null;
  /** Amounts the model gave that the listing text does not contain. Left out of the total. */
  unverified: number[];
};

export const FIELD_QUOTE = "FIELD";
export const PRICE_QUOTE = "PRICE";
