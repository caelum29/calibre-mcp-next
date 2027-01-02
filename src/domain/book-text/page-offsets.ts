// Where pages and their first lines start in PDF Book text, from the `\f` pdftotext ends each page with;
// which page an offset stands on is outline/place.ts.

/** Start offset of each 1-based page (index p-1), from the text's `\f` page breaks. */
export function scanPageStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\f") starts.push(i + 1);
  }
  return starts;
}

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
