// What a write did to a Book's Comments, as calibre_update_book shows it (ADR-0045): the old Comments
// as the Markdown view of #472, fenced by the tool, the new ones by length and start, and the markup of
// the old ones the view does not show, which a Markdown write drops. Pure.

/** The Comments a write changed. */
export interface CommentsDiff {
  /** The old Comments as the Markdown view, cut past 6,000 chars; null when the Book had none. */
  before: string | null;
  /** The length of the old view, whole, in chars. */
  beforeChars: number;
  /** The length of the new view, in chars; 0 for a clear. */
  afterChars: number;
  /** The new view's first 120 chars; "" for a clear. */
  afterStart: string;
  /** Elements of the old HTML the Markdown view does not show (h2, table, img), each once. */
  lostMarkup: string[];
}

/** The diff from the old stored HTML to the new; undefined when they hold the same Comments. */
export function commentsDiffOf(before: string, after: string): CommentsDiff | undefined {
  throw new Error(`not implemented: commentsDiffOf(${before.length}, ${after.length})`);
}
