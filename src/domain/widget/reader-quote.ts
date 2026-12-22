// The quote calibre_show_book takes from a PDF's Book text at the offset it was opened at, for the
// Reader to mark on the page (#718; the #711 amendment): the Book text and pdf.js's text layer agree
// on short runs far better than on offsets. And what calibre_reader answers of it (ADR-0054). Pure.
import { pdfPageAt, pdfPageSpans } from "../book-text/page-offsets.js";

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

/** What the Reader marks on the opened page, and where on it the offset stands. */
export interface ReaderQuote {
  /** The quote the model gave, else the Book text at the offset; null for none. */
  quote: string | null;
  /** Set for the Book text at the offset: the model did not ask for that mark. */
  ownQuote: boolean;
  /**
   * The share of the PDF page's letters and digits that stand before the offset; null without one.
   * A share, not a count: the Book text and pdf.js's text differ in white space, hyphens and ligatures.
   */
  offsetShare: number | null;
}

/** The {@link ReaderQuote} of a place opened; `text` is the PDF's Book text, null when it could not be had. */
export function readerQuote(
  { offset, highlight }: { offset?: number; highlight?: string },
  text: string | null,
): ReaderQuote {
  const there = offset !== undefined && text !== null ? { offset, text } : null;
  const own = highlight === undefined && there ? quoteAt(there.text, there.offset) : null;
  return {
    quote: highlight ?? own,
    ownQuote: own !== null,
    offsetShare: there && shareBefore(there.text, there.offset),
  };
}

const lettersIn = (text: string): number => text.normalize("NFKC").match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/** How much of the letters and digits of the page holding `offset` stands before it, from 0 to 1. */
function shareBefore(text: string, offset: number): number {
  const spans = pdfPageSpans(text);
  const span = spans[pdfPageAt(spans, offset) - 1];
  const total = span ? lettersIn(text.slice(span.start, span.end)) : 0;
  return span && total > 0 ? lettersIn(text.slice(span.start, offset)) / total : 0;
}
