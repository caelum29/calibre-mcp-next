// The quote the Reader takes from a PDF's Book text at the offset it was opened at, for the view to
// find on the page (#715, the #711 amendment): the Book text and pdf.js's text layer agree on short
// runs far better than on offsets. Pure.

/** The longest quote, in characters (the Spec's highlight limit). */
export const QUOTE_CHARS = 300;

// after a sentence's `.!?` ("3.14" is not one), or at the line's end
const QUOTE_END = /(?<=[.!?])(?=\s)|\n/;

/** The text from `offset` to the end of its sentence or line, never past its page; null when it has none. */
export function quoteAt(text: string, offset: number): string | null {
  const pageBreak = text.indexOf("\f", offset);
  const from = text.slice(offset, pageBreak === -1 ? text.length : pageBreak).trimStart();
  const end = QUOTE_END.exec(from)?.index ?? from.length;
  // a cut through a surrogate pair drops the half left over
  const quote = from.slice(0, Math.min(end, QUOTE_CHARS)).replace(/[\uD800-\uDBFF]$/, "");
  return quote.trimEnd() || null;
}
