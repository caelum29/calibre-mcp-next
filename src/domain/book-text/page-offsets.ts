// Page ↔ character-offset mapping over PDF Book text: pdftotext separates pages with `\f`.

/** Start offset of each 1-based page (index p-1), from the text's `\f` page breaks. */
export function scanPageStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\f") starts.push(i + 1);
  }
  return starts;
}

/** Where one page's text lies in a PDF's Book text: `[start, end)`, the page break after it left out. */
export interface PageSpan {
  start: number;
  end: number;
}

/**
 * The span of each page of a PDF's Book text, page 1 first. pdftotext ends every page with `\f`,
 * the last one too, so a text that ends in a page break has no page after it.
 */
export function pdfPageSpans(text: string): PageSpan[] {
  const starts = scanPageStarts(text);
  const count = starts.length > 1 && starts.at(-1) === text.length ? starts.length - 1 : starts.length;
  // a page ends where the next one's page break sits; the last, at the end of the text
  return starts.slice(0, count).map((start, i) => ({ start, end: (starts[i + 1] ?? text.length + 1) - 1 }));
}

/** The 1-based page holding the character at `offset`; a page break belongs to the page it ends. */
export const pdfPageAt = (spans: readonly PageSpan[], offset: number): number =>
  spans.findLastIndex((span) => span.start <= offset) + 1;

// pdftotext writes the page break `\f` at the start of the next page's first line
const LEADING_PAGE_BREAKS = /[^\S\n]*\f/y;

/**
 * Where the line at `lineStart` begins on its own page: past the page breaks that lead it, which
 * belong to the pages they end. A heading at the top of a page starts there (#751).
 */
export function pastPageBreaks(text: string, lineStart: number): number {
  LEADING_PAGE_BREAKS.lastIndex = lineStart;
  return LEADING_PAGE_BREAKS.test(text) ? LEADING_PAGE_BREAKS.lastIndex : lineStart;
}
