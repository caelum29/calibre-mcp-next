// Use-case: move Books to Calibre's trash (calibre_remove_books, #34). A call without a Confirmation
// makes the Preview and its signed Confirmation (ADR-0003); a call with an accepted one re-reads the
// Books, removes them only if none changed since the Preview, and after a removal with no answer
// checks one read before it reports an Unconfirmed write (ADR-0027). Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { Result } from "../domain/kernel/result.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { NoBookFound, RemovalReport, RemovalUnconfirmed } from "../domain/write/removal.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

/** The ports removeBooks reads, writes and signs through. */
export interface RemoveBooksPorts {
  server: ContentServer;
  writes: Pick<ContentServerWrites, "deleteBooks">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the Books, their Library, and the human's answer to an earlier Preview, if any. */
export interface RemoveBooksRequest {
  ids: readonly number[];
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Every way a removal can fail; after the Library is resolved, a failure names it (#138). */
export type RemoveBooksError =
  | LibraryResolutionError
  | ConfirmationRefused
  | InLibrary<ContentServerError | NoBookFound | ConfirmationRefused | RemovalUnconfirmed>;

/** Preview the removal `request` asks for, or apply the one its Confirmation accepted. */
export function removeBooks(
  ports: RemoveBooksPorts,
  request: RemoveBooksRequest,
): Promise<Result<RemovalReport, RemoveBooksError>> {
  throw new Error(`not implemented: removeBooks ${String(ports)} ${String(request)}`);
}

/** removeBooks bound to its ports: what the tool injects (ADR-0021). */
export type RemoveBooks = (request: RemoveBooksRequest) => Promise<Result<RemovalReport, RemoveBooksError>>;

/** Binds removeBooks to its ports; the Write module calls it through provideOverPorts. */
export const createRemoveBooks =
  (ports: RemoveBooksPorts): RemoveBooks =>
  (request) =>
    removeBooks(ports, request);

/** DI token for {@link RemoveBooks}. */
export const REMOVE_BOOKS = Symbol("RemoveBooks");
