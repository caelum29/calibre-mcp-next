// The excerpt of a Book's Comments that a Book line's `include` shows (ADR-0050, #680): the stored
// HTML as plain text, cut to its first characters. Book text, so a caller shows it only fenced. Pure.
import { htmlPlainText } from "../book-text/html-markdown.js";
import { noneOf } from "./sort-key.js";

/** The lookup name of a Book's Comments, as `include` writes it. */
export const COMMENTS_FIELD = "comments";

/** How much of each Book's Comments a page shows: enough to tell what the Book is about. */
export const DEFAULT_COMMENTS_CHARS = 150;

/** A Book's Comments as the plain-text excerpt calibre_find_books shows: cut with `…`, or `no value`. */
export function commentsExcerpt(comments: string | undefined, length = DEFAULT_COMMENTS_CHARS): string {
  // code points, so a cut never splits a surrogate pair
  const chars = Array.from(htmlPlainText(comments ?? ""));
  if (chars.length === 0) return noneOf("comments");
  return chars.length <= length ? chars.join("") : `${chars.slice(0, length).join("")}…`;
}
