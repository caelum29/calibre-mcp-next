// A Calibre search expression read the way Calibre's own parser reads it (#172): a `template:`
// search can run code inside Calibre before 9.2.1, so the Content Server adapter refuses one
// before it sends anything; find_books finds ISBN terms in it (#237) and the words it reads as
// Fields (#464). Pure: strings in and out.

// Calibre replaces these escapes before it splits the text, so none of them ends a word or a quote.
// Two characters stand in for each, so a token's place is its place in the query.
const ESCAPE = /\\[\\"()]/g;
// Calibre's tokens: a parenthesis, a quoted word, or a plain word; a quote never closed is a token
// of its own. Its parser is Python, whose \s also matches U+001C-U+001F and U+0085, so those end a
// word here too.
// oxlint-disable-next-line no-control-regex -- U+001C-U+001F are separators to Calibre's parser
const TOKEN = /[()]|"[^"]*"|[^"()\s\u001C-\u001F\u0085]+|"/g;
// As TOKEN, and as Calibre a word that starts with `@` runs on to its value: a user category's name
// may hold spaces (`@My Books:dune`).
// oxlint-disable-next-line no-control-regex -- as in TOKEN
const CATEGORY_TOKEN = /[()]|@.+?:[^")\s\u001C-\u001F\u0085]+|"[^"]*"|[^"()\s\u001C-\u001F\u0085]+|"/g;
// Calibre cuts super-quoted text out before it splits, so nothing inside one ends a word or names a Field.
const SUPER_QUOTED = /""".*?"""/gs;

/** One token of a search expression: its text as written, escapes included, and where it starts. */
export interface ExpressionToken {
  text: string;
  start: number;
}

/** An unclosed quote: Calibre searches what follows it literally, as one value. */
export const UNCLOSED_QUOTE = '"';

/**
 * The tokens of `query` in order, as Calibre splits them; whitespace between them is not a token.
 * After an {@link UNCLOSED_QUOTE} the scan goes on, so a reader can be stricter than Calibre.
 */
export function expressionTokens(query: string): ExpressionToken[] {
  return tokensBy(query, TOKEN);
}

function tokensBy(query: string, pattern: RegExp): ExpressionToken[] {
  return [...query.replaceAll(ESCAPE, "__").matchAll(pattern)].map(({ 0: { length }, index: start }) => ({
    text: query.slice(start, start + length),
    start,
  }));
}

/** A word Calibre reads as the Field of a term when the Library has one by that name, and its term. */
export interface LocationTerm {
  /** The part before the term's first colon, as written. */
  word: string;
  /** The whole term as written. */
  term: string;
}

/**
 * The `word:` terms of `query` that Calibre reads for a Field, in order: none inside quotes, and none
 * after an unclosed quote, where Calibre reads no further.
 */
export function locationTerms(query: string): LocationTerm[] {
  // Same length, so a token's place in the masked query is its place in the query.
  const masked = query.replaceAll(SUPER_QUOTED, (quoted) => "_".repeat(quoted.length));
  const tokens = tokensBy(masked, CATEGORY_TOKEN);
  const unclosed = tokens.findIndex(({ text }) => text === UNCLOSED_QUOTE);
  return tokens.slice(0, unclosed === -1 ? tokens.length : unclosed).flatMap(({ text, start }) => {
    const colon = text.indexOf(":");
    if (text.startsWith('"') || colon < 1) return [];
    const term = query.slice(start, start + text.length);
    return [{ word: term.slice(0, colon), term }];
  });
}

/** True when `query` holds a `template:` search anywhere, as Calibre would read it. */
export function isTemplateSearch(query: string): boolean {
  // Read past an unclosed quote, stricter than Calibre, so a hidden template is refused.
  return expressionTokens(query).some(({ text }) => {
    // A word's part before its first colon names its location; a quoted word keeps its opening
    // quote, so it never names one, as in Calibre, where it is always a value.
    const colon = text.indexOf(":");
    return colon !== -1 && text.slice(0, colon).toLowerCase() === "template";
  });
}

/**
 * True when `query` can be put in parentheses beside another term and mean what it means alone: every
 * parenthesis closed inside it and no quote left open (#240).
 */
export function isWholeExpression(query: string): boolean {
  let open = 0;
  for (const { text } of expressionTokens(query)) {
    if (text === UNCLOSED_QUOTE) return false;
    if (text === "(") open += 1;
    if (text === ")") open -= 1;
    // Closed before it was opened: it would close the parentheses put around it.
    if (open < 0) return false;
  }
  return open === 0;
}

/**
 * `query` with each `\(` and `\)` that Calibre's parser would unescape inside a `~` (regex) value
 * escaped again, so the regex engine gets the escape the agent wrote (#465, ADR-0042).
 */
export function escapeRegexParens(query: string): string {
  throw new Error(`not implemented: escapeRegexParens(${query})`);
}
