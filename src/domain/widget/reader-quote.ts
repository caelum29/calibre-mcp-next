// The quote calibre_show_book takes from a PDF's Book text at the offset it was opened at, for the
// Reader to mark on the page (#718; the #711 amendment): the Book text and pdf.js's text layer agree
// on short runs far better than on offsets. Pure.

/** The longest quote, in characters (the Spec's highlight limit). */
export const QUOTE_CHARS = 300;

// after a sentence's `.!?`, or at the line's end; not a sentence's end are the dot of "3.14" and the
// dot after a lone number or letter the quote starts with, as a heading's "1." or "A." does
const QUOTE_END = /(?<!^(?:\p{L}|[\d.]+)\.)(?<=[.!?])(?=\s)|\n/u;

/** The text from `offset` to the end of its sentence or line, never past its page; null when it has none. */
export function quoteAt(text: string, offset: number): string | null {
  const pageBreak = text.indexOf("\f", offset);
  const from = text.slice(offset, pageBreak === -1 ? text.length : pageBreak).trimStart();
  const end = QUOTE_END.exec(from)?.index ?? from.length;
  // a cut through a surrogate pair drops the half left over
  const quote = from.slice(0, Math.min(end, QUOTE_CHARS)).replace(/[\uD800-\uDBFF]$/, "");
  return quote.trimEnd() || null;
}
