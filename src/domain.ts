/** quote is verbatim listing text, or the sentinels "FIELD" / "PRICE". */
export type Amount = { pln: number; quote: string };

export type Fee =
  | { kind: "stated"; amount: Amount }
  | { kind: "none"; quote: string }
  | { kind: "unknown" };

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
  fixedExtras: (Amount & { label: string })[];
  metered: { label: string; estimatePln: number | null; quote: string }[];
};

export const FIELD_QUOTE = "FIELD";
export const PRICE_QUOTE = "PRICE";
