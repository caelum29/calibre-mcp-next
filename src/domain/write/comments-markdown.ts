// The Markdown a call writes as a Book's Comments (ADR-0045), as the HTML Calibre stores: the mirror of
// the read view of #472. Pure.

/** `markdown` as the HTML to store as Comments; "" (a clear) when it holds only whitespace. */
export function commentsHtml(markdown: string): string {
  throw new Error(`not implemented: commentsHtml(${markdown.length} chars)`);
}
