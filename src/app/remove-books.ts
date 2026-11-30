// Use-case: move Books to Calibre's trash (calibre_remove_books, #34). A call without a Confirmation
// makes the Preview and its signed Confirmation (ADR-0003); a call with an accepted one re-reads the
// Books, removes them only if none changed since the Preview, and after a removal with no answer
// checks one read before it reports an Unconfirmed write (ADR-0027). Domain + ports only.
import type { BookVersion } from "../domain/book/book.js";
import { webUiLink } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  changesSincePreview,
  confirmsCall,
  issueConfirmation,
  readConfirmation,
  type Confirmation,
  type ConfirmationRefused,
} from "../domain/write/confirmation.js";
import type { NoBookFound, Removal, RemovalBook, RemovalReport, RemovalUnconfirmed } from "../domain/write/removal.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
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
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | InLibrary<ContentServerError | NoBookFound | ConfirmationRefused | RemovalUnconfirmed>;

const OTHER_CALL = { code: "confirmation_invalid", reason: "other_call" } as const;

/** Preview the removal `request` asks for, or apply the one its Confirmation accepted. */
export async function removeBooks(
  ports: RemoveBooksPorts,
  request: RemoveBooksRequest,
): Promise<Result<RemovalReport, RemoveBooksError>> {
  const ids = [...new Set(request.ids)];
  if (!request.confirmation) return preview(ports, ids, request.library);
  const read = readConfirmation(ports.signer, request.confirmation.token, {
    purpose: "remove_books",
    now: ports.clock.now(),
  });
  if (!read.ok) return read;
  const confirmation = read.value;
  if (!confirmsCall(confirmation, ids)) return err(OTHER_CALL);
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: confirmation.libraryId,
    purpose: "write",
  });
  if (!library.ok) return library.error.code === "bound_to_other_library" ? err(OTHER_CALL) : err(library.error);
  if (!request.confirmation.accepted) {
    return ok({ outcome: "declined", libraryId: library.value, bookIds: confirmation.books.map((b) => b.id) });
  }
  return inLibrary(library.value, await apply(ports, library.value, confirmation));
}

/** The Preview of removing `ids` from the Library the call names, with its signed Confirmation. */
async function preview(
  ports: RemoveBooksPorts,
  ids: number[],
  requested: string | undefined,
): Promise<Result<RemovalReport, RemoveBooksError>> {
  // A write may not fall back on the Default Library while more than one is served (ADR-0026).
  const library = await ports.libraries.resolve({ requested, purpose: "write" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const found = await ports.server.bookSummaries(libraryId, ids);
  // Calibre's delete-books answers the same for a missing id, so existence is settled here (#31).
  if (!found.ok) return inLibrary(libraryId, found);
  if (found.value.length === 0) return err({ code: "book_not_found", ids, libraryId });
  const books = found.value.map(({ id, lastModified }) => ({ id, lastModified }));
  const issued = issueConfirmation(ports.signer, { purpose: "remove_books", libraryId, ids, books }, ports.clock.now());
  return ok({
    outcome: "preview",
    libraryId,
    books: found.value.map((book) => removalBook(ports.settings.serverUrl, libraryId, book)),
    notFound: missingFrom(ids, books),
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
  });
}

/** The accepted removal: re-read, refuse when a Book changed since the Preview, else remove once. */
async function apply(
  ports: RemoveBooksPorts,
  libraryId: string,
  confirmation: Confirmation,
): Promise<Result<Removal, ContentServerError | ConfirmationRefused | RemovalUnconfirmed>> {
  const previewed = confirmation.books.map((book) => book.id);
  const current = await ports.server.bookSummaries(libraryId, previewed);
  if (!current.ok) return current;
  const { changed, gone } = changesSincePreview(confirmation, current.value);
  if (changed.length > 0 || gone.length > 0) {
    return err({ code: "confirmation_invalid", reason: "books_changed", changed, gone });
  }
  const removed = await removedAfterWrite(ports, libraryId, previewed);
  if (!removed.ok) return removed;
  return ok({
    outcome: "removed",
    libraryId,
    books: current.value.map((book) => removalBook(ports.settings.serverUrl, libraryId, book)),
    notFound: missingFrom(confirmation.ids, confirmation.books),
    confirmedByReRead: removed.value.confirmedByReRead,
  });
}

/**
 * One delete-books write, and when no answer came, one read of the Books: all gone is a Committed
 * write; any still there leaves it an Unconfirmed write, per Book. The read is not a retry (ADR-0027).
 */
async function removedAfterWrite(
  ports: RemoveBooksPorts,
  libraryId: string,
  ids: number[],
): Promise<Result<{ confirmedByReRead: boolean }, ContentServerError | RemovalUnconfirmed>> {
  const sent = await ports.writes.deleteBooks(libraryId, ids);
  if (sent.ok) return ok({ confirmedByReRead: false });
  if (sent.error.code !== "write_unconfirmed") return sent;
  const reread = await ports.server.bookSummaries(libraryId, ids);
  // A failed read leaves it an Unconfirmed write, with every Book unaccounted for.
  const still = new Set(reread.ok ? reread.value.map((book) => book.id) : ids);
  if (still.size === 0) return ok({ confirmedByReRead: true });
  const remaining = ids.filter((id) => still.has(id));
  return err({ ...sent.error, gone: ids.filter((id) => !still.has(id)), remaining });
}

const removalBook = (serverUrl: string, libraryId: string, book: BookVersion): RemovalBook => ({
  id: book.id,
  title: book.title,
  authors: book.authors,
  link: webUiLink(serverUrl, libraryId, book.id),
});

/** The ids no found Book has. */
const missingFrom = (ids: readonly number[], found: readonly { id: number }[]): number[] => {
  const seen = new Set(found.map((book) => book.id));
  return ids.filter((id) => !seen.has(id));
};

/** removeBooks bound to its ports: what the tool injects (ADR-0021). */
export type RemoveBooks = (request: RemoveBooksRequest) => Promise<Result<RemovalReport, RemoveBooksError>>;

/** Binds removeBooks to its ports; the Write module calls it through provideOverPorts. */
export const createRemoveBooks =
  (ports: RemoveBooksPorts): RemoveBooks =>
  (request) =>
    removeBooks(ports, request);

/** DI token for {@link RemoveBooks}. */
export const REMOVE_BOOKS = Symbol("RemoveBooks");
