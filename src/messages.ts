import type { Costs, Listing } from "./domain.ts";

export type Request = { type: "extract"; listing: Listing } | { type: "open-options" };

export type Reply =
  | { status: "ok"; costs: Costs }
  | { status: "no-key" }
  | { status: "error"; message: string };
