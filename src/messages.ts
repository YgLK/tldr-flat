import type { Costs, Listing } from "./domain.ts";
import type { ModelId } from "./student.ts";

/** Content script -> background. */
export type Request = { type: "extract"; listing: Listing };

export type Reply = { status: "ok"; costs: Costs } | { status: "error"; message: string };

/** Background -> offscreen document (src/offscreen.ts). */
export type OffscreenRequest = { target: "offscreen"; model: ModelId; listing: Listing };

export type OffscreenReply = { status: "ok"; text: string } | { status: "error"; message: string };
