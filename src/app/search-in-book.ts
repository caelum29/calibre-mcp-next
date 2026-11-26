// Use-case: Passages of one Book text. Stub for the failing test of #23.
import type { BookPassages } from "../domain/book-passages.js";
import type { LibraryNotFound } from "../domain/library-choice.js";
import type { PassageMode } from "../domain/passages.js";
import type { Result } from "../domain/result.js";
import type { InvalidPattern } from "../domain/safe-regex.js";
import type { BookTextError, BookTextSource, ContentServer, PatternTimeout, RegexScanner } from "./ports.js";

export interface SearchInBookPorts {
  server: ContentServer;
  texts: BookTextSource;
  regex: RegexScanner;
}

export interface SearchInBookRequest {
  library?: string | undefined;
  id: number;
  format?: string | undefined;
  query: string;
  mode: PassageMode;
  /** Most Passages to give, best first (in text order). */
  limit: number;
}

export type SearchInBookError = BookTextError | LibraryNotFound | InvalidPattern | PatternTimeout;

export function searchInBook(
  _ports: SearchInBookPorts,
  _request: SearchInBookRequest,
): Promise<Result<BookPassages, SearchInBookError>> {
  throw new Error("not implemented");
}
