import type { Costs, Listing } from "./domain.ts";
import type { ModelId } from "./student.ts";

/** Content script or options page -> background. */
export type Request = { type: "extract"; listing: Listing } | { type: "download"; model: ModelId };

/** Content script -> offscreen document (broadcast): the user is scrolling or typing, hold the next listing. */
export type Activity = { type: "user-activity" };

/** The answer to "extract". */
export type Reply = { status: "ok"; costs: Costs } | { status: "error"; message: string };

/** Background or options page -> offscreen document (src/offscreen.ts). Only "extract" gets an answer with text. */
export type OffscreenRequest = { target: "offscreen" } & (
  | { type: "extract"; model: ModelId; listing: Listing }
  | { type: "download"; model: ModelId }
  | { type: "cancel-download"; model: ModelId }
  /** The user picked another extractor (null: the rules); work queued for any other model is dropped. */
  | { type: "active-model"; model: ModelId | null }
);

export type OffscreenReply = { status: "ok"; text: string } | { status: "error"; message: string };

/** Offscreen document -> background and options page (broadcast). `progress` runs from 0 to 1 in each phase. */
export type DownloadState = { type: "download-state"; model: ModelId } & (
  | { state: "running"; phase: "download" | "load"; progress: number }
  | { state: "done" }
  | { state: "cancelled" }
  | { state: "error"; message: string }
);
