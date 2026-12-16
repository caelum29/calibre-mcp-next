// The display rule for Calibre's long text (#472): a Book's Comments and a custom column of
// datatype comments. HTML becomes Markdown through the converter Notes use; a column Calibre
// interprets as Markdown or plain text shows as it is. Whole up to 6,000 chars, then cut with a mark
// that names where the whole text is (decided with Artem in #443, row 8). Pure.
import { htmlMarkdown } from "../book-text/html-markdown.js";

/** How Calibre interprets a long-text column (`display.interpret_as`); Comments are always HTML. */
export const LONG_TEXT_FORMS = ["html", "markdown", "long-text", "short-text"] as const;
export type LongTextForm = (typeof LONG_TEXT_FORMS)[number];

/** Shown whole up to this: of 1,292 Books of a real Library, 10 have 4,000+ chars of HTML, none 8,000+ (#472). */
const MAX_LONG_TEXT_CHARS = 6000;

const count = (n: number): string => n.toLocaleString("en-US");

/** How much of a long text a call asks for. */
export interface LongTextView {
  full: boolean;
}

/**
 * `value` as the model reads it, cut past 6,000 chars with `link` (the Book's web UI page) in the
 * mark; null when it has nothing to show.
 */
export function shownLongText(value: string, form: LongTextForm, view: LongTextView): string | null {
  const link = String(view.full);
  const text = form === "html" ? htmlMarkdown(value) : value;
  if (text.trim() === "") return null;
  // Code points, so a cut never splits a character in two.
  const chars = Array.from(text);
  if (chars.length <= MAX_LONG_TEXT_CHARS) return text;
  const kept = chars.slice(0, MAX_LONG_TEXT_CHARS).join("");
  return `${kept}… [cut at ${count(MAX_LONG_TEXT_CHARS)} of ${count(chars.length)} chars; the whole text in Calibre: ${link}]`;
}
