// The time limit of one Book text read, by the kind of read the caller asks for (ADR-0063). Pure.
import { BOOK_TEXT_DOWNLOAD_MS } from "../content-server/download-total.js";

/**
 * Which kind of read a Book text request makes: a tool call, one Book of a page that must end at `endsAt`
 * (ms on the server's clock), or one Book of an Index build whose conversion may take `conversionMs`.
 */
export type BookTextRead =
  | { kind: "call" }
  | { kind: "page"; endsAt: number }
  | { kind: "build"; conversionMs: number };

/** Whether nobody waits to read this text: a batch read, of a build or a page, is no use of a cached text (ADR-0060). */
export const isBatchRead = (read: BookTextRead | undefined): boolean => read !== undefined && read.kind !== "call";

/** How long the conversion of one Format may take, both runs of ebook-convert together. */
export const CONVERSION_MS = 120_000;

/** The same for a Book of `index build`: a hung converter must not hold up a build of hours. */
export const BUILD_CONVERSION_MS = 600_000;

/** When the download must end, retries included; undefined for a build, which has no total. */
export function downloadEndsAt(read: BookTextRead, now: number): number | undefined {
  if (read.kind === "build") return undefined;
  return read.kind === "page" ? read.endsAt : now + BOOK_TEXT_DOWNLOAD_MS;
}

/** How long is left of a page, 0 once it ended; undefined for the kinds that have no end. */
export function pageLeftMs(read: BookTextRead, now: number): number | undefined {
  return read.kind === "page" ? Math.max(0, read.endsAt - now) : undefined;
}

/** How long a conversion that starts now may take. */
export function conversionLimitMs(read: BookTextRead, now: number): number {
  if (read.kind === "build") return read.conversionMs;
  return Math.min(CONVERSION_MS, pageLeftMs(read, now) ?? CONVERSION_MS);
}
