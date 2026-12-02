// A Calibre search expression read the way Calibre's own parser reads it (#172): a `template:`
// search can run code inside Calibre before 9.2.1, so the Content Server adapter refuses one
// before it sends anything; find_books finds ISBN terms in it (#237). Pure: strings in and out.

// Calibre replaces these escapes before it splits the text, so none of them ends a word or a quote.
// Two characters stand in for each, so a token's place is its place in the query.
const ESCAPE = /\\[\\"()]/g;
// Calibre's tokens: a parenthesis, a quoted word, or a plain word; a quote never closed is a token
// of its own. Its parser is Python, whose \s also matches U+001C-U+001F and U+0085, so those end a
// word here too.
// oxlint-disable-next-line no-control-regex -- U+001C-U+001F are separators to Calibre's parser
const TOKEN = /[()]|"[^"]*"|[^"()\s\u001C-\u001F\u0085]+|"/g;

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
  return [...query.replaceAll(ESCAPE, "__").matchAll(TOKEN)].map(({ 0: { length }, index: start }) => ({
    text: query.slice(start, start + length),
    start,
  }));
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
