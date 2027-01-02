// Use-case: the ISBN printed in the text of one Book in the Library (ADR-0041, #460). Downloads the
// Format the text extraction would choose, extracts it with the add path's bound, scans it and gives
// the candidates, with a Metadata proposal when they are one ISBN. Read-only. Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { SIDE_DOWNLOAD_MS } from "../domain/content-server/download-total.js";
import type { ExtractionError } from "../domain/book-text/extraction-error.js";
import { ISBN_SCAN_BOUND } from "../domain/book/file-probe.js";
import { settle, type IsbnFinding } from "../domain/curation/isbn-finding.js";
import { scanBookForIsbns } from "../domain/curation/isbn-scan.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Clock, Settings } from "./ports/runtime.js";

type FindIsbnServer = Pick<ContentServer, "book" | "formatFile">;

/** What findIsbn reads through: the Content Server, the Library choice, the converters, the clock and the Write gate. */
export interface FindIsbnPorts {
  server: FindIsbnServer;
  libraries: BookResolver;
  extractor: TextExtractor;
  /** Sets the end of the download. */
  clock: Clock;
  settings: Pick<Settings, "writeEnabled">;
}

/** One call of calibre_find_isbn, in camelCase. */
export interface FindIsbnRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  bookId: number | string;
  /** The tool call's signal: cancelling the call stops its download or conversion (#151, #959). */
  signal?: AbortSignal | undefined;
}

/** Every way the call is refused or fails; an ISBN-less Book is a finding, not an error. */
export type FindIsbnError =
  | ContentServerError
  | BookNotFound
  | LibraryNotFound
  | ExtractionError
  | InLibrary<ContentServerError | BookNotFound | ExtractionError>;

/** The Book's call-independent facts every finding carries. */
interface Found {
  libraryId: string;
  bookId: number;
  title: string;
  storedIsbn: string | null;
  writesOff: boolean;
}

/** The ISBN candidates in the Book's text, with the proposal when they are unambiguous. */
export async function findIsbn(
  ports: FindIsbnPorts,
  request: FindIsbnRequest,
): Promise<Result<IsbnFinding, FindIsbnError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const named = await ports.libraries.bookId(libraryId, request.bookId);
  if (!named.ok) return inLibrary(libraryId, named);
  const bookId = named.value;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return inLibrary(libraryId, book);
  if (!book.value) {
    return inLibrary(libraryId, err<BookNotFound>({ code: "book_not_found", id: String(bookId), libraryId }));
  }
  const { title, formats, identifiers } = book.value;
  const stored = identifiers["isbn"]?.trim();
  const found: Found = {
    libraryId,
    bookId,
    title,
    storedIsbn: stored === undefined || stored === "" ? null : stored,
    writesOff: !ports.settings.writeEnabled,
  };
  const scan = await scanBookForIsbns(formats, {
    download: (format) =>
      ports.server.formatFile(
        { libraryId, bookId, format },
        { endsAt: ports.clock.now() + SIDE_DOWNLOAD_MS, signal: request.signal },
      ),
    extract: (format, bytes) => ports.extractor.extract({ format, bytes }, request.signal, ISBN_SCAN_BOUND),
  });
  if (!scan.ok) return inLibrary(libraryId, scan);
  const { format, candidates, none } = scan.value;
  if (none !== null) return ok({ ...found, format, candidates, outcome: none, proposal: null });
  return ok({ ...found, format, candidates, ...settle(candidates, found.storedIsbn) });
}

/** Binds findIsbn to its ports; the Curation module calls it through provideOverPorts. */
export const createFindIsbn =
  (ports: FindIsbnPorts): FindIsbn =>
  (request) =>
    findIsbn(ports, request);

/** The bound use-case the tool injects. */
export type FindIsbn = (request: FindIsbnRequest) => Promise<Result<IsbnFinding, FindIsbnError>>;

/** DI token for {@link FindIsbn}. */
export const FIND_ISBN = Symbol("FindIsbn");
