// What `calibre_search_notes` reports (#181): one page of a Note search, or one Category item's whole
// Note, and the failures only it has. Pure: the use-case in app/search-notes.ts gathers the facts; the
// tool maps them to its structuredContent.
import type { Note, NoteRef } from "./note.js";

/** The first Calibre with `/get-note-from-item-val`, which one item's Note goes through. */
export const ONE_NOTE_SINCE = "7.0";

/** What a call asked for: the text searched for, or the item whose Note was asked for. */
export type NotesForm = { kind: "search"; query: string } | { kind: "item"; ref: NoteRef };

/** A Note as the report gives it: with the calibre_find_books query that lists exactly its item's Books. */
export interface FoundNote extends Note {
  /** Null for a Category Calibre has no exact search for by item name. */
  query: string | null;
}

/** The Note with its item's Books query. */
export function foundNote(note: Note): FoundNote {
  throw new Error(`not implemented: foundNote(${note.item})`);
}

/** One page of the Notes a search found, or the one item's Note, with what was asked and how to go on. */
export interface FoundNotes {
  libraryId: string;
  form: NotesForm;
  /** How many Notes match in all: for one item, 1 with its Note and 0 without. */
  total: number;
  /** Position of this page's first Note among all matches, from 0. */
  offset: number;
  notes: FoundNote[];
  /** Continues the same search at the next page; null on the last page and for one item. */
  nextCursor: string | null;
}

/** A call that is not exactly one of the two forms: a query, or a category and an item. */
export interface NoteFormMismatch {
  code: "invalid_input";
  reason: "one_form";
}

/** A Category that takes no Notes in Calibre, such as rating or formats. */
export interface NoNotesInCategory {
  code: "invalid_input";
  reason: "no_notes_in_category";
  category: string;
}

/** The Category has no item of that name, in any case. */
export interface NoteItemNotFound {
  code: "category_item_not_found";
  category: string;
  item: string;
}

/** A Calibre older than the one-item route: `version` is the one the Content Server named. */
export interface NoteRouteTooOld {
  code: "calibre_too_old";
  needed: string;
  version: string;
}
