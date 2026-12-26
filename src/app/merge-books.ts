// Use-case: merge Source Books into a Target Book (calibre_merge_books, #493, ADR-0043). A call without a
// Confirmation makes the Preview of the whole merge; a call with an accepted one re-reads the Books and, only
// if none changed since, adds the missing Formats, writes the Fields and the cover, and sends the Source
// Books to Calibre's trash last. A step that fails stops the steps after it. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import type { MergeInvalid, MergeReport } from "../domain/write/book-merge.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { ConfirmationAnswer } from "../domain/write/confirmation-route.js";
import type { NoBookFound } from "../domain/write/removal.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

/** The ports mergeBooks reads, writes and signs through. */
export interface MergeBooksPorts {
  server: Pick<ContentServer, "annotations" | "bookSummaries" | "cover" | "formatFile" | "search">;
  writes: Pick<ContentServerWrites, "addFormat" | "deleteBooks" | "setFields">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the Target Book, its Source Books, their Library, and the human's answer to an earlier Preview, if any. */
export interface MergeBooksRequest {
  targetId: number;
  /** The first Source Book that has a value gives it, so their order counts. */
  sourceIds: readonly number[];
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: ConfirmationAnswer | undefined;
}

/** Every way a merge can fail with nothing written; after the Library is resolved, a failure names it (#138). */
export type MergeBooksError =
  | MergeInvalid
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | InLibrary<ContentServerError | NoBookFound | ConfirmationRefused>;

/** Preview the merge `request` asks for, or apply the one its Confirmation accepted. */
export function mergeBooks(
  _ports: MergeBooksPorts,
  { targetId }: MergeBooksRequest,
): Promise<Result<MergeReport, MergeBooksError>> {
  return Promise.reject(new Error(`mergeBooks: not implemented for Book ${targetId}`));
}
