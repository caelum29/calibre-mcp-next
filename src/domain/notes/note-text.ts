// What `calibre_search_notes` says (#181): a page of Notes or one item's Note as text, the Note text
// inside the Untrusted fence, and the messages of its own failures. Pure: the tool picks which one to call.
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { oneLine } from "../kernel/one-line.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { InLibrary } from "../library/in-library.js";
import { ONE_NOTE_SINCE, type FoundNotes, type NoteItemNotFound, type NoteRouteTooOld } from "./found-notes.js";
import type { Note, NoteRef } from "./note.js";

/** Notes a page of a search shows, each an excerpt Calibre cut short (ADR-0010 result budget). */
export const NOTES_LIMIT = { max: 50, default: 20 } as const;

/** `authors: Jane Austen`, how a line names a Category item. */
const itemOf = (ref: NoteRef): string => `${oneLine(ref.category)}: ${oneLine(ref.item)}`;

/** The line naming the Note's item and whether it is all of it, then its text inside the fence. */
function noteBlock(note: Note, fence: UntrustedFence): string {
  return `- ${itemOf(note)}, ${note.excerpt ? "excerpt" : "whole Note"}\n${fence.wrap(note.text)}`;
}

/** How to go on from a Note: the item's Books, and an excerpt's whole Note. */
const NEXT_CALLS =
  "To list an item's Books, call calibre_find_books with the exact search <category>:\"=<item>\". For an excerpt's whole Note, call calibre_search_notes with its category and item.";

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
export function formatFoundNotes(found: FoundNotes, fence: UntrustedFence): string {
  return found.form.kind === "search"
    ? formatNotePage(found, found.form.query, fence)
    : formatItemNote(found, found.form.ref, fence);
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

/** The one-item route came with Calibre 7.0. */
export function describeNoteRouteTooOld(error: NoteRouteTooOld): string {
  return `The Calibre behind the Content Server is ${error.version}: reading one item's Note needs Calibre ${error.needed} or newer. Ask the user to update Calibre.`;
}

/** The `notes` command came with Calibre 9.18; one item's Note works on older ones. */
export function describeNoteSearchTooOld(error: Extract<ContentServerError, { code: "calibre_too_old" }>): string {
  return `The Calibre at ${error.url} has no Note search: it needs Calibre ${error.needed} or newer. Ask the user to update Calibre. One item's whole Note works from Calibre ${ONE_NOTE_SINCE}: pass category and item instead of query.`;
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
