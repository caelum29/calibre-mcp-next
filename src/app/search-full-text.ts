// Use-case: Calibre full-text search over one Library. Stub for the failing test of #19.
import type { ContentServerError } from "../domain/content-server-error.js";
import type { FullTextHits } from "../domain/full-text-hits.js";
import type { LibraryNotFound } from "../domain/library-choice.js";
import type { Result } from "../domain/result.js";
import type { ContentServer, Stemmer } from "./ports.js";

export interface SearchFullTextPorts {
  server: ContentServer;
  stemmer: Stemmer;
}

export interface SearchFullTextRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** FTS5 query, sent to Calibre unchanged. */
  query: string;
  /** How many of the best-matching Books to give, with snippets. */
  limit: number;
}

export type SearchFullTextError = ContentServerError | LibraryNotFound;

export function searchFullText(
  _ports: SearchFullTextPorts,
  _request: SearchFullTextRequest,
): Promise<Result<FullTextHits, SearchFullTextError>> {
  throw new Error("not implemented");
}
