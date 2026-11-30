// The ISBN terms of a Calibre search expression, rewritten to match an ISBN in both forms (#237,
// ADR-0033): Calibre matches an identifier as text, so an ISBN-10 does not find its ISBN-13.
import { isbnForms, isValidIsbn } from "./isbn.js";

/** The expression to send to Calibre, and whether it differs from the one given. */
export interface IsbnExpansion {
  query: string;
  expanded: boolean;
}

// Calibre's lexer: whitespace, a parenthesis, a quoted string (`\"` does not close it, and an
// unclosed one runs to the end), or a word up to the next whitespace, quote or parenthesis.
// Every character falls in one of them, so the tokens joined give the query back.
const TOKEN = /\s+|[()]|"((?:\\"|[^"])*)(")?|[^\s"()]+/g;

// Calibre's names for the isbn identifier, in any case; a match prefix (=, ~, ^) fails the checksum.
const ISBN_LOCATION = /^(?:isbn|identifiers?:isbn):/i;

interface Token {
  text: string;
  /** What a closed quoted string holds between its quotes; undefined for any other token. */
  quoted: string | undefined;
}

function tokensOf(query: string): Token[] {
  return [...query.matchAll(TOKEN)].map(([text, inside, closing]) => ({
    text,
    quoted: closing === undefined ? undefined : inside,
  }));
}

/** The ISBN of the `isbn:` term starting at `tokens[at]` and how many tokens it spans; undefined for any other. */
function isbnTermAt(tokens: readonly Token[], at: number): { isbn: string; span: number } | undefined {
  const word = tokens[at]?.text ?? "";
  const location = ISBN_LOCATION.exec(word)?.[0];
  if (location === undefined) return undefined;
  const inWord = word.slice(location.length);
  // `isbn:"…"` lexes as the word `isbn:` and the quoted string after it.
  const term = inWord === "" ? { isbn: tokens[at + 1]?.quoted, span: 2 } : { isbn: inWord, span: 1 };
  return term.isbn !== undefined && isValidIsbn(term.isbn) ? { isbn: term.isbn, span: term.span } : undefined;
}

/** `identifiers:isbn:` for each form, in parentheses when there are two, so `not` and `and` still take one term. */
function bothForms(isbn: string): string {
  const terms = isbnForms(isbn).map((form) => `identifiers:isbn:${form}`);
  return terms.length > 1 ? `(${terms.join(" or ")})` : terms.join("");
}

function expandTerms(query: string): string {
  const tokens = tokensOf(query);
  const out: string[] = [];
  let at = 0;
  while (at < tokens.length) {
    const term = isbnTermAt(tokens, at);
    out.push(term === undefined ? (tokens[at]?.text ?? "") : bothForms(term.isbn));
    at += term?.span ?? 1;
  }
  return out.join("");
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
