// One Calibre full-text search, as `calibre_search_full_text` reports it: the matching Books with
// their snippets. Types, not interfaces: this is the tool's structuredContent. Stub for the
// failing test of #19.
import type { ErrorCode } from "./error-codes.js";
import type { FtsIndexing } from "./full-text-matches.js";

export type FullTextHit = {
  id: number;
  title: string;
  authors: string[];
  /** Snippets of the Book's text, each match between `>>` and `<<`; null when not fetched. */
  snippets: string[] | null;
};

export type FullTextHits = {
  libraryId: string;
  query: string;
  /** How many Books match in all. */
  total: number;
  /** The best `limit` of them, best first. */
  books: FullTextHit[];
  indexing: FtsIndexing;
  /** Why snippet fetching stopped early, so later Books have none; null when it did not. */
  snippetsStoppedBy: ErrorCode | null;
};
