// The excerpt of a Book's Comments that a Book line's `include` shows (ADR-0050, #680): the stored
// HTML as plain text, cut to its first characters. Book text, so a caller shows it only fenced. Pure.

/** A Book's Comments as the plain-text excerpt calibre_find_books shows: cut with `…`, or `no value`. */
export function commentsExcerpt(_comments: string | undefined): string {
  throw new Error("not implemented");
}
