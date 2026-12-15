// What a write did to a Book's Comments, as calibre_update_book shows it (ADR-0045): the old Comments
// as the Markdown view of #472, fenced, the new ones by length and start, and the markup of the old
// ones the view does not show, which a Markdown write drops. Pure.
import { htmlMarkdown } from "../book-text/html-markdown.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { cappedLongText } from "../book/long-text.js";
import { oneLine } from "../kernel/one-line.js";
import { markupTags } from "../outline/markup-tags.js";
import type { FieldValue } from "./field-values.js";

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

/** How much of the new Comments the diff shows: the model wrote them, so their start is enough. */
const AFTER_START_CHARS = 120;

/** Elements the Markdown view does not show: a heading reads as a line, a table as run-on text, an image not at all. */
const NOT_SHOWN: ReadonlySet<string> = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "table", "img"]);

/** The cut mark of the old Comments: Calibre no longer holds the rest once the write replaced it. */
const OVERWRITTEN = "the rest is not shown, and this write replaced it";

/** The elements of `html` the view does not show, each once, in the order they first open. */
function lostMarkupOf(html: string): string[] {
  const lost: string[] = [];
  for (const tag of markupTags(html)) {
    if (!tag.closing && NOT_SHOWN.has(tag.name) && !lost.includes(tag.name)) lost.push(tag.name);
  }
  return lost;
}

/**
 * The diff from the Comments a Book held before a write (its stored HTML, undefined for none) to what
 * the write stored (`comments` as read back, absent or null when cleared); undefined when they are the same.
 */
export function commentsDiffOf(stored: string | undefined, written: FieldValue): CommentsDiff | undefined {
  const before = stored ?? "";
  const after = typeof written === "string" ? written : "";
  // Calibre strips the ends of what it stores, so only the rest tells two values apart.
  if (before.trim() === after.trim()) return undefined;
  const old = htmlMarkdown(before);
  const now = Array.from(htmlMarkdown(after));
  return {
    before: old === "" ? null : cappedLongText(old, OVERWRITTEN),
    beforeChars: Array.from(old).length,
    afterChars: now.length,
    afterStart: now.slice(0, AFTER_START_CHARS).join(""),
    lostMarkup: lostMarkupOf(before),
  };
}

const chars = (n: number): string => `${n.toLocaleString("en-US")} chars`;

/** The new Comments as the diff names them, `310 chars ("A short intro…")`; null for a clear. */
export function commentsAfterText(diff: CommentsDiff): string | null {
  if (diff.afterChars === 0) return null;
  const more = diff.afterChars > AFTER_START_CHARS ? "…" : "";
  return `${chars(diff.afterChars)} ("${oneLine(diff.afterStart)}${more}")`;
}

/** The diff's lines before the fence: the change, and the markup it dropped when there was any. */
export function commentsDiffLines(diff: CommentsDiff): string[] {
  const before = diff.beforeChars === 0 ? "none" : chars(diff.beforeChars);
  const lost =
    diff.lostMarkup.length === 0
      ? []
      : [
          `The old Comments held markup the Markdown view does not show, and this write dropped it: ${diff.lostMarkup.join(", ")}.`,
        ];
  return [`- comments: ${before} → ${commentsAfterText(diff) ?? "none"}`, ...lost];
}

/** The old Comments under their label inside `fence`, after its legend; none when the Book had none. */
export function commentsBeforeLines(diff: CommentsDiff, fence: UntrustedFence): string[] {
  return diff.before === null ? [] : [UNTRUSTED_FENCE_LEGEND, "Comments before the write:", fence.wrap(diff.before)];
}
