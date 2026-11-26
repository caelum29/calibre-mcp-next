// Use-case: one window of a Book text. Stub for the failing test of #21.
import type { BookWindow, InvalidPosition, InvalidReadCursor } from "../domain/book-window.js";
import type { LibraryNotFound } from "../domain/library-choice.js";
import type { Result } from "../domain/result.js";
import type { BookTextError, BookTextSource, ContentServer } from "./ports.js";

export interface ReadBookPorts {
  server: ContentServer;
  texts: BookTextSource;
}

export interface ReadBookRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to read; omitted = the cursor's, else BookTextSource's choice. */
  format?: string | undefined;
  cursor?: string | undefined;
  /** Where to start without a cursor; omitted = 0. */
  offset?: number | undefined;
  /** Longest window, in characters. */
  maxChars: number;
}

export type ReadBookError = BookTextError | LibraryNotFound | InvalidReadCursor | InvalidPosition;

export function readBook(_ports: ReadBookPorts, _request: ReadBookRequest): Promise<Result<BookWindow, ReadBookError>> {
  throw new Error("not implemented");
}
