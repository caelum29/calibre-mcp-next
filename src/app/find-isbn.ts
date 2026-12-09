// Use-case: the ISBN printed in the text of one Book in the Library (ADR-0041, #460). Downloads the
// Format the text extraction would choose, extracts it with the add path's bound, scans it and gives
// the candidates, with a Metadata proposal when they are one ISBN. Read-only. Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { ExtractionError } from "../domain/book-text/extraction-error.js";
import type { IsbnFinding } from "../domain/curation/isbn-finding.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

/** What findIsbn reads through: the Content Server, the Library choice, the converters and the Write gate. */
export interface FindIsbnPorts {
  server: ContentServer;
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

/** The ISBN candidates in the Book's text, with the proposal when they are unambiguous. */
export function findIsbn(
  _ports: FindIsbnPorts,
  _request: FindIsbnRequest,
): Promise<Result<IsbnFinding, FindIsbnError>> {
  return Promise.reject(new Error("not implemented: findIsbn"));
}
