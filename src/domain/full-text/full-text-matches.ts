// What Calibre full-text search answers before any snippet: the matching Books, best first, and
// how far Calibre's own indexing has got. Types, not interfaces: they end up in structuredContent.
import type { BookSummary } from "../book/book.js";
import type { UnknownNamedSearch } from "../library/named-searches.js";

/** How many Book files Calibre has still to index for full-text search, of how many. */
export type FtsIndexing = { left: number; total: number };

/**
 * Calibre could not parse `within`, the Search expression that limits a full-text search (#467): the
 * expression is wrong, not the full-text query.
 */
export type InvalidWithin = {
  code: "invalid_input";
  reason: "unparsable_within";
  within: string;
  /** The Saved search or Virtual library it names and the Library lacks, when that is why (#498). */
  unknownName?: UnknownNamedSearch;
  /** Why, in Calibre's own words, when it gave a reason and no name is unknown: from 9.22 on (#1020). */
  calibreReason?: string;
};

/** A search with no query and no Cursor to take one from (#447). */
export type NoFullTextQuery = {
  code: "invalid_input";
  reason: "no_query";
};

export type FtsMatches = {
  /** Each matching Book once, at the rank of its best-matching Format. */
  books: BookSummary[];
  indexing: FtsIndexing;
};

/**
 * The markers Calibre's `/fts/snippets` puts around a match when the call names none: the ASCII
 * file and record separators, which Book text does not use, unlike `>>` in C++ code.
 */
export const CALIBRE_HIGHLIGHT = { start: "\u001c", end: "\u001e" } as const;
