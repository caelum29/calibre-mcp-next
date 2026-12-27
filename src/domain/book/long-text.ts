// The display rule for Calibre's long text (ADR-0049): a Book's Comments and a custom column of
// datatype comments. Shown as Calibre stores it, HTML too, so what the model reads is what it
// writes back. Cut past 6,000 chars, whole on request up to 30,000. The Book card shows
// the human the Comments as plain text instead (#475). Pure.
import { htmlPlainLines } from "../book-text/html-markdown.js";

/** How Calibre interprets a long-text column (`display.interpret_as`); Comments are always HTML. */
export const LONG_TEXT_FORMS = ["html", "markdown", "long-text", "short-text"] as const;
export type LongTextForm = (typeof LONG_TEXT_FORMS)[number];

/** A view's cut, in chars: of 1,292 Books of a real Library, 10 have 4,000+ chars of HTML, none 8,000+ (#472). */
const VIEW_CHARS = 6000;

/** The most a call gets of one long text, `full_comments` included. */
const MAX_CHARS = 30_000;

const count = (n: number): string => n.toLocaleString("en-US");

// Code points, so a cut never splits a character in two.
const lengthOf = (value: string): number => Array.from(value).length;

/** How long a long text is, as a diff says it: `1,204 chars`. */
export const charCount = (value: string): string => `${count(lengthOf(value))} chars`;

/** `value` cut past `max` chars, with the mark {@link holdsCutMark} finds; `rest` ends the mark. */
function cut(value: string, max: number, rest: string): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${chars.slice(0, max).join("")}… [cut at ${count(max)} of ${count(chars.length)} chars${rest}]`;
}

/** What calibre_get_book's description and its `full_comments` parameter say about the two limits. */
export const FULL_COMMENTS_CLAUSE = `a cut one comes whole, up to ${count(MAX_CHARS)} chars, with full_comments=true`;
export const FULL_COMMENTS_PARAM = `true: the whole description and long-text columns, up to ${count(MAX_CHARS)} chars each, instead of ${count(VIEW_CHARS)}.`;

/** How much of a long text a call asks for. */
export interface LongTextView {
  full: boolean;
}

/** `value` as the model reads it, cut with a mark past `view`'s limit; null when it has nothing to show. */
export function shownLongText(value: string, _form: LongTextForm, view: LongTextView): string | null {
  if (value.trim() === "") return null;
  return view.full
    ? cut(value, MAX_CHARS, ", the most calibre_get_book shows; the rest is only in Calibre")
    : cut(
        value,
        VIEW_CHARS,
        `; calibre_get_book with full_comments=true gives the whole text, up to ${count(MAX_CHARS)} chars`,
      );
}

/** A Book's Comments as its Book card shows them: plain text with a view's cut; undefined when they hold no text. */
export function cardComments(html: string): string | undefined {
  const text = htmlPlainLines(html);
  return text === "" ? undefined : cut(text, VIEW_CHARS, "; the whole text is in Calibre");
}

/** `value` as the diff of the write that replaced it shows it: a view's cut, whose mark says the rest is gone (#672). */
export const replacedLongText = (value: string): string =>
  cut(value, VIEW_CHARS, "; the rest is not shown, and this write replaced it");

/** How a refusal shows the cut mark it found, with the view's numbers. */
export const CUT_MARK_EXAMPLE = `[cut at ${count(VIEW_CHARS)} of … chars; …]`;

/** The start of a cut mark of either view, whatever its counts. */
const CUT_MARK = /\[cut at [\d,]+ of [\d,]+ chars[;,] /;

/** Whether `text` holds a cut mark: it was shown cut, so it is not the whole text (ADR-0049). */
export const holdsCutMark = (text: string): boolean => CUT_MARK.test(text);
