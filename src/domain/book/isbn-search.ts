// The ISBN terms of a Calibre search expression, rewritten to match an ISBN in both forms (#237,
// ADR-0033): Calibre matches an identifier as text, so an ISBN-10 does not find its ISBN-13.
import { isbnForms, isValidIsbn } from "./isbn.js";
import { expressionTokens, UNCLOSED_QUOTE, type ExpressionToken } from "./search-expression.js";

/** The expression to send to Calibre, and whether it differs from the one given. */
export interface IsbnExpansion {
  query: string;
  expanded: boolean;
}

// Calibre's names for the isbn identifier, in any case. A match prefix (=, ~, ^) stays in the
// value and fails the checksum, so an exact or regex search is left as written.
const ISBN_LOCATION = /^(?:isbn|identifiers?:isbn):/i;

/** An ISBN term: where it starts and ends in the query, and its checksum-valid ISBN. */
interface IsbnTerm {
  start: number;
  end: number;
  isbn: string;
}

const endOf = (token: ExpressionToken): number => token.start + token.text.length;

/** The value of an `isbn:` word: in the word, or the quoted word right after a bare `isbn:`. */
function valueOf(word: ExpressionToken, inWord: string, next: ExpressionToken | undefined) {
  if (inWord !== "") return { isbn: inWord, end: endOf(word) };
  // `isbn:"…"` lexes as the word `isbn:` and the quoted word touching it; a touching parenthesis
  // gives an empty value, and isbnTerms reads no token from an unclosed quote on.
  if (next?.start !== endOf(word)) return undefined;
  return { isbn: next.text.slice(1, -1), end: endOf(next) };
}

/** The ISBN term `word` starts, with the token after it; undefined unless its value is a valid ISBN. */
function isbnTermAt(word: ExpressionToken, next: ExpressionToken | undefined): IsbnTerm | undefined {
  const location = ISBN_LOCATION.exec(word.text)?.[0];
  if (location === undefined) return undefined;
  const value = valueOf(word, word.text.slice(location.length), next);
  return value !== undefined && isValidIsbn(value.isbn) ? { start: word.start, ...value } : undefined;
}

/** The ISBN terms Calibre reads as such: none after an unclosed quote, whose rest it reads as one value. */
function isbnTerms(query: string): IsbnTerm[] {
  const tokens = expressionTokens(query);
  const unclosed = tokens.findIndex(({ text }) => text === UNCLOSED_QUOTE);
  const read = unclosed === -1 ? tokens : tokens.slice(0, unclosed);
  return read.flatMap((token, at) => isbnTermAt(token, read[at + 1]) ?? []);
}

/** `identifiers:isbn:` for each form, in parentheses when there are two, so `not` and `and` still take one term. */
function bothForms(isbn: string): string {
  const [isbn13, isbn10] = isbnForms(isbn);
  if (isbn10 === undefined) return `identifiers:isbn:${isbn13}`;
  return `(identifiers:isbn:${isbn13} or identifiers:isbn:${isbn10})`;
}

/** `query` with each ISBN term replaced, everything between the terms copied as written. */
function expandTerms(query: string): string {
  let sent = "";
  let from = 0;
  for (const { start, end, isbn } of isbnTerms(query)) {
    sent += `${query.slice(from, start)}${bothForms(isbn)}`;
    from = end;
  }
  return sent + query.slice(from);
}

/**
 * True when `expandIsbns(query)` sends some ISBN in both forms; false when every ISBN it expands
 * has one form (a `979` ISBN-13), or there is none.
 */
export function sendsBothForms(query: string): boolean {
  const isbns = isValidIsbn(query) ? [query] : isbnTerms(query).map(({ isbn }) => isbn);
  return isbns.some((isbn) => isbnForms(isbn).length > 1);
}

/**
 * Each ISBN term of `query` replaced by `identifiers:isbn:` for both its forms: the whole query
 * when it is just a checksum-valid ISBN, and every `isbn:`, `identifier:isbn:` or
 * `identifiers:isbn:` term whose value is one. Everything else stays as written.
 */
export function expandIsbns(query: string): IsbnExpansion {
  const sent = isValidIsbn(query) ? bothForms(query) : expandTerms(query);
  return { query: sent, expanded: sent !== query };
}
