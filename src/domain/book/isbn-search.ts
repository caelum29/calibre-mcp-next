// The ISBN terms of a Calibre search expression, rewritten to match an ISBN in both forms (#237,
// ADR-0033): Calibre matches an identifier as text, so an ISBN-10 does not find its ISBN-13.
import { isbnForms, isValidIsbn } from "./isbn.js";

/** The expression to send to Calibre, and whether it differs from the one given. */
export interface IsbnExpansion {
  query: string;
  expanded: boolean;
}

// The tokens of Calibre's lexer that can hold an ISBN term, so none is found inside another:
// a quoted string (`\"` does not close it; an unclosed one runs to the end), an `isbn:`,
// `identifier:isbn:` or `identifiers:isbn:` term with its quoted or plain value, or any other word
// up to whitespace, a quote or a parenthesis. No alternative can fail after it starts, so the scan
// never backtracks. A match prefix (=, ~, ^) stays in the value and fails the checksum.
const TOKEN = /"(?:[^"\\]|\\"?)*"?|(?:isbn|identifiers?:isbn):(?:"((?:[^"\\]|\\"?)*)(")?|([^\s"()]*))|[^\s"()]+/gi;

/** `identifiers:isbn:` for each form, in parentheses when there are two, so `not` and `and` still take one term. */
function bothForms(isbn: string): string {
  const [isbn13, isbn10] = isbnForms(isbn);
  if (isbn10 === undefined) return `identifiers:isbn:${isbn13}`;
  return `(identifiers:isbn:${isbn13} or identifiers:isbn:${isbn10})`;
}

/**
 * The token with its ISBN in both forms when it is an ISBN term with a checksum-valid value.
 * `groups` are TOKEN's: the quoted value, its closing quote, the plain value.
 */
function expandToken(token: string, ...groups: (string | undefined)[]): string {
  const [quoted, closing, plain] = groups;
  // An unclosed quote after `isbn:` leaves both undefined.
  const isbn = closing === undefined ? plain : quoted;
  return isbn !== undefined && isValidIsbn(isbn) ? bothForms(isbn) : token;
}

/**
 * Each ISBN term of `query` replaced by `identifiers:isbn:` for both its forms: the whole query
 * when it is just a checksum-valid ISBN, and every `isbn:`, `identifier:isbn:` or
 * `identifiers:isbn:` term whose value is one. Everything else stays as written.
 */
export function expandIsbns(query: string): IsbnExpansion {
  const sent = isValidIsbn(query) ? bothForms(query) : query.replaceAll(TOKEN, expandToken);
  return { query: sent, expanded: sent !== query };
}
