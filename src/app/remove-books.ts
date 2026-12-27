// Use-case: move Books to Calibre's trash (calibre_remove_books, #34). A call without a Confirmation
// makes the Preview and its signed Confirmation (ADR-0003); a call with an accepted one re-reads the
// Books, removes them only if none changed since the Preview, and after a removal with no answer
// checks one read before it reports an Unconfirmed write (ADR-0027). Domain + ports only.
import type { BookVersion } from "../domain/book/book.js";
import { bookIdsOf, type NamedBookId } from "../domain/book/book-ref.js";
import { webUiLink } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { callDigest, heldSince, type BooksBinding, type ConfirmationRefused } from "../domain/write/confirmation.js";
import { runBooksRoute } from "../domain/write/books-route.js";
import type { ConfirmationAnswer, RouteScope } from "../domain/write/confirmation-route.js";
import type { NoBookFound, Removal, RemovalBook, RemovalReport, RemovalUnconfirmed } from "../domain/write/removal.js";
import { missingFrom } from "../domain/write/report-lines.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import type { BookResolver, LibraryResolutionError } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

type RemoveBooksServer = Pick<ContentServer, "bookSummaries">;

/** The ports removeBooks reads, writes and signs through. */
export interface RemoveBooksPorts {
  server: RemoveBooksServer;
  writes: Pick<ContentServerWrites, "deleteBooks">;
  libraries: BookResolver;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the Books, their Library, and the human's answer to an earlier Preview, if any. */
export interface RemoveBooksRequest {
  /** Numeric book ids or uuids, bare or as `uuid:…`; one that names no Book is reported, not refused. */
  ids: readonly (number | string)[];
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: ConfirmationAnswer | undefined;
}

/** Every way a removal can fail; after the Library is resolved, a failure names it (#138). */
export type RemoveBooksError =
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  Exclude<LibraryResolutionError, BoundToOtherLibrary> | ConfirmationRefused | InLibrary<RemovalFailure>;

/** Why a removal fails once its Library is resolved. */
type RemovalFailure = ContentServerError | NoBookFound | ConfirmationRefused | RemovalUnconfirmed;

/** Preview the removal `request` asks for, or apply the one its Confirmation accepted. */
export function removeBooks(
  ports: RemoveBooksPorts,
  { ids: refs, library, confirmation }: RemoveBooksRequest,
): Promise<Result<RemovalReport, RemoveBooksError>> {
  const { signer, clock, libraries } = ports;
  return runBooksRoute(
    {
      signer,
      now: () => clock.now(),
      resolve: (request) => libraries.resolve(request),
      bookIds: (libraryId, named) => libraries.bookIds(libraryId, named),
    },
    { purpose: "remove_books", refs, library, confirmation },
    (named) => {
      const ids = [...new Set(named)];
      return ok({
        call: callDigest(signer, { ids }),
        steps: {
          preview: (scope) => preview(ports, scope, ids),
          declined: (libraryId, { books }) => ({
            outcome: "declined",
            libraryId,
            bookIds: books.map((book) => book.id),
          }),
          confirm: ({ libraryId }, binding) => apply(ports, libraryId, { ids, binding }),
        },
      });
    },
  );
}

/** The Preview of removing `ids`, with its signed Confirmation. */
async function preview(
  ports: RemoveBooksPorts,
  { libraryId, issue }: RouteScope<"remove_books">,
  ids: readonly NamedBookId[],
): Promise<Result<RemovalReport, RemovalFailure>> {
  const found = await ports.server.bookSummaries(libraryId, bookIdsOf(ids));
  // Calibre's delete-books answers the same for a missing id, so existence is settled here (#31).
  if (!found.ok) return found;
  if (found.value.length === 0) return err({ code: "book_not_found", ids: [...ids] });
  return ok({
    outcome: "preview",
    libraryId,
    books: found.value.map((book) => removalBook(ports.settings.serverUrl, libraryId, book)),
    notFound: missingFrom(ids, found.value),
    ...issue({ shape: "books", books: found.value }),
  });
}

/** The accepted removal: re-read, refuse when a Book changed since the Preview, else remove once. */
async function apply(
  ports: RemoveBooksPorts,
  libraryId: string,
  { ids, binding }: { ids: readonly NamedBookId[]; binding: BooksBinding },
): Promise<Result<Removal, ContentServerError | ConfirmationRefused | RemovalUnconfirmed>> {
  const previewed = binding.books.map((book) => book.id);
  const current = await ports.server.bookSummaries(libraryId, previewed);
  if (!current.ok) return current;
  const held = heldSince(ports.signer, binding, { found: current.value.length, books: current.value });
  if (held !== "held") return err(held);
  const removed = await removedAfterWrite(ports, libraryId, previewed);
  if (!removed.ok) return removed;
  return ok({
    outcome: "removed",
    libraryId,
    books: current.value.map((book) => removalBook(ports.settings.serverUrl, libraryId, book)),
    notFound: missingFrom(ids, binding.books),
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

/** removeBooks bound to its ports: what the tool injects (ADR-0021). */
export type RemoveBooks = (request: RemoveBooksRequest) => Promise<Result<RemovalReport, RemoveBooksError>>;

/** Binds removeBooks to its ports; the Write module calls it through provideOverPorts. */
export const createRemoveBooks =
  (ports: RemoveBooksPorts): RemoveBooks =>
  (request) =>
    removeBooks(ports, request);

/** DI token for {@link RemoveBooks}. */
export const REMOVE_BOOKS = Symbol("RemoveBooks");
