// What `calibre_search_notes` says (#181): a page of Notes or one item's Note as text, the Note text
// inside the Untrusted fence, and the messages of its own failures. Pure: the tool picks which one to call.
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { oneLine } from "../kernel/one-line.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { InLibrary } from "../library/in-library.js";
import type { FoundNote, FoundNotes, NoteItemNotFound } from "./found-notes.js";
import type { NoteRef } from "./note.js";
import type { Limit } from "../kernel/limit.js";

/** Notes a page of a search shows, each an excerpt Calibre cut short (ADR-0010 result budget). */
export const NOTES_LIMIT = { max: 50, default: 20, min: 0 } as const satisfies Limit;

/** `authors: Jane Austen`, how a line names a Category item. */
const itemOf = (ref: NoteRef): string => `${oneLine(ref.category)}: ${oneLine(ref.item)}`;

/** `Books: tags:"=Rust"`, the item's calibre_find_books query, or that Calibre has none for it. */
const booksOf = (note: FoundNote): string =>
  note.query === null ? "no exact search" : `Books: ${oneLine(note.query)}`;

/** The line naming the Note's item, whether it is all of it and its Books query, then its text inside the fence. */
function noteBlock(note: FoundNote, fence: UntrustedFence): string {
  return `- ${itemOf(note)}, ${note.excerpt ? "excerpt" : "whole Note"} — ${booksOf(note)}\n${fence.wrap(note.text)}`;
}

/** How to go on from a Note: the item's Books, and an excerpt's whole Note. */
const NEXT_CALLS =
  "To list an item's Books, call calibre_find_books with the query that ends its line. For an excerpt's whole Note, call calibre_search_notes with its category and item.";

/** The summary line's tail when `limit` 0 asked for the count alone. */
const NONE_LISTED = "None listed for limit 0: pass a limit above 0 to list them.";

/** Why a search found none, so the model neither retries elsewhere blindly nor reports a fault. */
const NONE_FOUND =
  "This searches only the Notes the user keeps in Calibre on authors, series, tags and other Category items. For words in the Books' text use calibre_search_full_text; for the highlights and notes the user made while reading use calibre_search_annotations.";

/** One item's Note, or the answer that it has none (Calibre has the item: not a failure). */
function formatItemNote(found: FoundNotes, ref: NoteRef, fence: UntrustedFence): string {
  const [note] = found.notes;
  if (note === undefined) {
    return `Library ${found.libraryId} has the ${oneLine(ref.category)} item ${oneLine(ref.item)}, but no Note on it. 0 found, offset 0. Only the user can write one, in Calibre.`;
  }
  return [
    `The Note on ${itemOf(ref)} in Library ${found.libraryId} (${found.total} found, offset ${found.offset}):`,
    UNTRUSTED_FENCE_LEGEND,
    noteBlock(note, fence),
    NEXT_CALLS,
  ].join("\n");
}

/** A page of a search: a summary line, how to read the fence, one block per Note, the next cursor. */
function formatNotePage(found: FoundNotes, query: string, fence: UntrustedFence): string {
  const { total, offset, notes } = found;
  const scope = `matching ${oneLine(query)} in Library ${found.libraryId}`;
  if (total === 0) return `No Notes ${scope}. 0 found, offset 0. ${NONE_FOUND}`;
  const summary = `${total} ${total === 1 ? "Note" : "Notes"} ${scope}`;
  if (notes.length === 0) return `${summary}. None from offset ${offset} on: search again without a cursor.`;
  return [
    `${summary}, offset ${offset}, showing ${offset + 1}–${offset + notes.length}:`,
    UNTRUSTED_FENCE_LEGEND,
    ...notes.map((note) => noteBlock(note, fence)),
    found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`,
    NEXT_CALLS,
  ].join("\n");
}

/** The result as text: one item's Note, or a page of a search. */
export function formatFoundNotes(found: FoundNotes, fence: UntrustedFence, limit?: number): string {
  if (found.form.kind === "item") return formatItemNote(found, found.form.ref, fence);
  // a count asked for with limit 0 has no page to show; a search that found none says so in full
  if (limit === 0 && found.total > 0) {
    return `${found.total} ${found.total === 1 ? "Note" : "Notes"} matching ${oneLine(found.form.query)} in Library ${found.libraryId}. ${NONE_LISTED}`;
  }
  return formatNotePage(found, found.form.query, fence);
}

/** A call that is not exactly one of the two forms. */
export const NOTE_FORMS =
  "Give exactly one of the two forms: a query (words to find in every Note, such as intro to Rust), or a category and an item (that item's whole Note, such as category authors and item Jane Austen).";

/** A Category that takes no Notes. */
export function describeNoNotesInCategory(category: string): string {
  return `Calibre keeps no Notes on ${oneLine(category)}. It keeps them on authors, series, tags, publisher, languages and some custom columns (#shelf): pass one of those as category.`;
}

/** The Category has no such item: not the same as an item without a Note. */
export function describeNoteItemNotFound(error: InLibrary<NoteItemNotFound>): string {
  return `Library ${error.libraryId} has no ${oneLine(error.category)} item named ${oneLine(error.item)}, in any case. Check its spelling with calibre_find_books, or search every Note by text with query instead.`;
}

/** Why calibre_search_notes refused a cursor, and how to go on. */
export function describeNoteCursor(error: InvalidCursor<"other_search">): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by calibre_search_notes of this server. Pass the cursor exactly as the last result gave it, or search again without one.";
    case "other_search":
      return "This cursor continues a different search (another query or library_id), or the call also names a category or item. Pass only the cursor, or the same query and library_id it came from, or search again without one.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_search_notes");
  }
}

/** Calibre could not parse the query (its `[false, reason]`). */
export function describeNoteQuery(query: string, reason: string): string {
  return `Calibre could not parse the Note query ${JSON.stringify(query)}: ${reason}. Bare words match any form, "a phrase" in double quotes matches in order, word* matches a prefix, and AND/OR/NOT go between terms.`;
}

/**
 * The Content Server refused the search for want of write access: Calibre's rule for its `notes`
 * command, not this server's, which still changes nothing with its Write gate off. One item's Note
 * goes through a route Calibre serves without write access.
 */
export function describeNotesRefused(url: string, reason: string): string {
  return `The Content Server at ${url} refused to search the Notes: ${reason}. Calibre runs its notes command, even to search, only for a login that may make changes. One item's whole Note needs no write access: pass category and item instead of query. Only the user can allow the search, in Calibre: Preferences > Sharing over the net, either "Allow un-authenticated local connections to make changes" for a server without a login, or, under User accounts, let this server's user make changes. This server still changes nothing in the Library while its Write gate (CALIBRE_MCP_ENABLE_WRITE) is off.`;
}
