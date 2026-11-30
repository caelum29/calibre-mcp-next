// The ISBN terms of a Calibre search expression, rewritten to match an ISBN in both forms (#237,
// ADR-0033): Calibre matches an identifier as text, so an ISBN-10 does not find its ISBN-13.

/** The expression to send to Calibre, and whether it differs from the one given. */
export interface IsbnExpansion {
  query: string;
  expanded: boolean;
}

/**
 * Each ISBN term of `query` replaced by `identifiers:isbn:` for both its forms: the whole query
 * when it is just a checksum-valid ISBN, and every `isbn:`, `identifier:isbn:` or
 * `identifiers:isbn:` term whose value is one. Everything else stays as written.
 */
export function expandIsbns(query: string): IsbnExpansion {
  throw new Error(`not implemented: expandIsbns(${query})`);
}
