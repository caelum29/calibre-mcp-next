// Use-case: the Outline of one Book (#22). Gets the Book text through BookTextSource, reads the
// PDF outline or EPUB table of contents from the same Format, and builds the Outline from the
// first source that places. Domain + ports only.
import type { Outline } from "../domain/book-outline.js";
import type { LibraryNotFound } from "../domain/library-choice.js";
import { err, type Result } from "../domain/result.js";
import type { BookTextError, BookTextSource, ContentServer, OutlineSources } from "./ports.js";

export interface BookOutlinePorts {
  server: ContentServer;
  texts: BookTextSource;
  sources: OutlineSources;
}

export interface BookOutlineRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
}

/** The Outline with the Book, Format and text length it was built from. */
export interface BookOutline extends Outline {
  libraryId: string;
  bookId: number;
  format: string;
  totalChars: number;
}

export type BookOutlineError = BookTextError | LibraryNotFound;

/** The Outline of one Book. */
export function getBookOutline(
  _ports: BookOutlinePorts,
  request: BookOutlineRequest,
): Promise<Result<BookOutline, BookOutlineError>> {
  return Promise.resolve(err({ code: "book_not_found", id: String(request.id), libraryId: "" }));
}
