// Use-case: one tag change to many Books (calibre_update_books, #243). A call without a Confirmation
// makes the Preview and its signed Confirmation (ADR-0003); a call with an accepted one re-reads the
// Books, writes each changed Book with its own set-fields in id order (ADR-0035), and stops at the
// first failed or Unconfirmed write (ADR-0027). Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import type { Result } from "../domain/kernel/result.js";
import type { BulkUpdateInvalid } from "../domain/write/bulk-update.js";
import type { BulkUpdateReport } from "../domain/write/bulk-update-report.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { NoBookFound } from "../domain/write/removal.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

/** The ports updateBooks reads, writes and signs through. */
export interface UpdateBooksPorts {
  server: ContentServer;
  writes: Pick<ContentServerWrites, "setFields">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the Selection, its Library, the tag operations, and the human's answer to a Preview. */
export interface UpdateBooksRequest {
  ids?: readonly number[] | undefined;
  /** A Calibre search; only refused until the search Selection (#244). */
  query?: string | undefined;
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  addTags?: readonly string[] | undefined;
  removeTags?: readonly string[] | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Every way the call can fail as a whole; after the Library is resolved, a failure names it (#138). */
export type UpdateBooksError =
  | BulkUpdateInvalid
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | InLibrary<ContentServerError | NoBookFound | ConfirmationRefused>;

/** Preview the change `request` asks for, or apply the one its Confirmation accepted. */
export function updateBooks(
  ports: UpdateBooksPorts,
  request: UpdateBooksRequest,
): Promise<Result<BulkUpdateReport, UpdateBooksError>> {
  throw new Error(`not implemented: updateBooks ${ports.settings.serverUrl} ${String(request.ids)}`);
}

/** updateBooks bound to its ports: what the tool injects (ADR-0021). */
export type UpdateBooks = (request: UpdateBooksRequest) => Promise<Result<BulkUpdateReport, UpdateBooksError>>;

/** Binds updateBooks to its ports; the Write module will call it through provideOverPorts. */
export const createUpdateBooks =
  (ports: UpdateBooksPorts): UpdateBooks =>
  (request) =>
    updateBooks(ports, request);

/** DI token for {@link UpdateBooks}. */
export const UPDATE_BOOKS = Symbol("UpdateBooks");
