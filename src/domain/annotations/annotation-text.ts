// What `calibre_search_annotations` says (#180): the page of Annotations as text, with highlighted
// text and notes inside the Untrusted fence, and the messages of its own failures. Pure: the tool
// picks which one to call.
import { fenceLongValues } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { MAX_TITLE_CHARS } from "../book/book-line.js";
import { cut, oneLine } from "../kernel/one-line.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { Annotation, AnnotationReader, AnnotationType } from "./annotation.js";
import type { FoundAnnotations } from "./found-annotations.js";
import type { Limit } from "../kernel/limit.js";

/** Annotations a page shows, each with its Book title cut to MAX_TITLE_CHARS (ADR-0010 result budget). */
export const ANNOTATIONS_LIMIT = { max: 50, default: 20, min: 0 } as const satisfies Limit;

/** The chapter path on one line, outermost first; null when Calibre gave none. */
export function chapterOf(annotation: Annotation): string | null {
  const path = annotation.chapter.map(oneLine).filter((title) => title !== "");
  return path.length === 0 ? null : path.join(" › ");
}

/** Who made it, as the text names it. */
function readerOf(madeBy: AnnotationReader): string {
  return madeBy.reader === "desktop" ? "the desktop viewer" : `the web reader user ${oneLine(madeBy.user)}`;
}

/** `Annotations`, `highlights` or `bookmarks`, by count and the one type asked for. */
function nounOf(type: AnnotationType | null, count: number): string {
  const one = type ?? "Annotation";
  return count === 1 ? one : `${one}s`;
}

/** ` matching <query> of Book <id> in Library <id>`, the parts the search had. */
function scopeOf(found: FoundAnnotations): string {
  const matching = found.query === null ? "" : ` matching ${oneLine(found.query)}`;
  const book = found.bookId === null ? "" : ` of Book ${found.bookId}`;
  return `${matching}${book} in Library ${found.libraryId}`;
}

/** The line naming the Annotation, then its text and the human's note, each inside the fence. */
function annotationText(a: Annotation, fence: UntrustedFence): string {
  const chapter = chapterOf(a);
  const fenceLong = fenceLongValues((text) => fence.wrap(text));
  // TOC text, but a place label in one line: only a long one has room to pose as instructions (#886)
  const where = chapter === null ? "" : ` in ${fenceLong(chapter)}`;
  const title = fenceLong(a.bookTitle, cut(oneLine(a.bookTitle), MAX_TITLE_CHARS));
  const head = `- Book ${a.bookId}: ${title} (${a.format}) — ${a.type}${where}, by ${readerOf(a.madeBy)}, ${a.timestamp}`;
  const note = a.note === null ? [] : ["  Note:", fence.wrap(a.note)];
  return [head, fence.wrap(a.text), ...note].join("\n");
}

/** The summary line's tail when `limit` 0 asked for the count alone. */
const NONE_LISTED = "None listed for limit 0: pass a limit above 0 to list them.";

/** Why none came back, so the model neither retries with full-text search nor reports a fault. */
const NONE_FOUND =
  "0 found, offset 0. This searches only the highlights and bookmarks the user made in Calibre's viewers (the desktop viewer and the web reader): the user has marked nothing that matches. Do not retry with calibre_search_full_text: it searches the Books' text, not what the user marked.";

/**
 * The page as text: a summary line, how to read the fence, one block per Annotation, then the next
 * cursor and the tools that open a Book next.
 */
export function formatFoundAnnotations(found: FoundAnnotations, fence: UntrustedFence, limit?: number): string {
  const { total, offset, annotations } = found;
  if (total === 0) return `No ${nounOf(found.type, 0)}${scopeOf(found)}. ${NONE_FOUND}`;
  const summary = `${total} ${nounOf(found.type, total)}${scopeOf(found)} (highlights and bookmarks made in Calibre's viewers)`;
  if (limit === 0) return `${summary}. ${NONE_LISTED}`;
  if (annotations.length === 0) return `${summary}. None from offset ${offset} on: search again without a cursor.`;
  const shown = `offset ${offset}, showing ${offset + 1}–${offset + annotations.length}`;
  return [
    `${summary}, ${shown}:`,
    UNTRUSTED_FENCE_LEGEND,
    ...annotations.map((a) => annotationText(a, fence)),
    found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`,
    "To read around one, call calibre_read_book or calibre_search_in_book with its book_id and format.",
  ].join("\n");
}

/** A call with neither `query` nor `book_id`. */
export const NO_ANNOTATION_SCOPE =
  "Name what to search: a query (words in the highlighted text, notes and bookmark titles), a book_id (that Book's full list), or both. Without either the call would list every Annotation of the Library.";

/** Why calibre_search_annotations refused a cursor, and how to go on. */
export function describeAnnotationCursor(error: InvalidCursor<"other_search">): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by calibre_search_annotations of this server. Pass the cursor exactly as the last result gave it, or search again without one.";
    case "other_search":
      return "This cursor continues a different search (another query, book_id, type or library_id). Pass only the cursor, or the same values it came from, or search again without one.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_search_annotations");
  }
}

/** Calibre could not parse the query (its `[false, reason]`). */
export function describeAnnotationQuery(query: string, reason: string): string {
  return `Calibre could not parse the Annotation query ${JSON.stringify(query)}: ${reason}. Bare words match any form, "a phrase" in double quotes matches in order, word* matches a prefix, and AND/OR/NOT go between terms.`;
}

/**
 * The Content Server refused the command for want of write access (#180): Calibre's rule for its
 * `annotations` command, not this server's, which still changes nothing with its Write gate off.
 */
export function describeAnnotationsRefused(url: string, reason: string): string {
  return `The Content Server at ${url} refused to give the Annotations: ${reason}. Calibre runs its annotations command, even to read, only for a login that may make changes. Only the user can allow it, in Calibre: Preferences > Sharing over the net, either "Allow un-authenticated local connections to make changes" for a server without a login, or, under User accounts, let this server's user make changes. This server still changes nothing in the Library while its Write gate (CALIBRE_MCP_ENABLE_WRITE) is off.`;
}
