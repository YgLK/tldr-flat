import type { Costs, Listing } from "./domain.ts";

/** Content script -> background. */
export type Request = { type: "extract"; listing: Listing };
export type Reply = { status: "ok"; costs: Costs } | { status: "error"; message: string };

/** Content script -> offscreen page (broadcast): the user is scrolling or typing, hold the next listing. */
export type Activity = { type: "user-activity" };

/** Background -> offscreen page, which answers with the model's text. */
export type ModelRequest = { type: "ask-model"; listing: Listing };
export type ModelReply = { status: "ok"; text: string } | { status: "error"; message: string };

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
