// Use-case: the ISBN printed in the text of one Book in the Library (ADR-0041, #460). Downloads the
// Format the text extraction would choose, extracts it with the add path's bound, scans it and gives
// the candidates, with a Metadata proposal when they are one ISBN. Read-only. Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { ExtractionError } from "../domain/book-text/extraction-error.js";
import { chooseExtractFormat } from "../domain/book-text/extract-format.js";
import { hasTextLayer } from "../domain/book-text/text-layer.js";
import { ISBN_SCAN_BOUND, isbnCandidatesInText } from "../domain/book/file-probe.js";
import { settle, type IsbnFinding, type NoIsbnReason } from "../domain/curation/isbn-finding.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

type FindIsbnServer = Pick<ContentServer, "book" | "formatFile">;

/** What findIsbn reads through: the Content Server, the Library choice, the converters and the Write gate. */
export interface FindIsbnPorts {
  server: FindIsbnServer;
  libraries: LibraryResolver;
  extractor: TextExtractor;
  settings: Pick<Settings, "writeEnabled">;
}

/** One call of calibre_find_isbn, in camelCase. */
export interface FindIsbnRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  bookId: number;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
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

/** A finding with no candidates: the Format read, if any, and why there are none. */
const without = (found: Found, format: string | null, outcome: NoIsbnReason): IsbnFinding => ({
  ...found,
  format,
  candidates: [],
  outcome,
  proposal: null,
});

/** The ISBN candidates in the Book's text, with the proposal when they are unambiguous. */
export async function findIsbn(
  ports: FindIsbnPorts,
  request: FindIsbnRequest,
): Promise<Result<IsbnFinding, FindIsbnError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const book = await ports.server.book(libraryId, request.bookId);
  if (!book.ok) return inLibrary(libraryId, book);
  if (!book.value) {
    return inLibrary(libraryId, err<BookNotFound>({ code: "book_not_found", id: String(request.bookId), libraryId }));
  }
  const { title, formats, identifiers } = book.value;
  const stored = identifiers["isbn"]?.trim();
  const found: Found = {
    libraryId,
    bookId: request.bookId,
    title,
    storedIsbn: stored === undefined || stored === "" ? null : stored,
    writesOff: !ports.settings.writeEnabled,
  };
  const format = chooseExtractFormat(formats);
  if (format === undefined) return ok(without(found, null, "no_readable_format"));
  const file = await ports.server.formatFile(libraryId, request.bookId, format);
  if (!file.ok) return inLibrary(libraryId, file);
  const raw = await ports.extractor.extract({ format, bytes: file.value }, request.signal, ISBN_SCAN_BOUND);
  if (!raw.ok) return scanFailure(found, format, raw.error);
  // the same rule the Book text use-case applies before it keeps a text
  if (!hasTextLayer(format, raw.value.text)) return ok(without(found, format, "no_text_layer"));
  const candidates = isbnCandidatesInText(raw.value.text);
  return ok({ ...found, format, candidates, ...settle(candidates, found.storedIsbn) });
}

/** An extraction that gave no text: the ones that only mean "no ISBN here" are findings, the rest fail the call. */
function scanFailure(found: Found, format: string, error: ExtractionError): Result<IsbnFinding, FindIsbnError> {
  switch (error.code) {
    case "no_text_layer":
      return ok(without(found, format, "no_text_layer"));
    case "conversion_timeout":
      return ok(without(found, format, "out_of_time"));
    case "no_extractable_format":
    case "converter_missing":
      return ok(without(found, null, "no_readable_format"));
    default:
      return inLibrary(found.libraryId, err(error));
  }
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
