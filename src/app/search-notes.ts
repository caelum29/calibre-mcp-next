// Use-case: the Notes of one Library (#181), a text search a page at a time, or one Category item's
// whole Note. Calibre gives every hit at once, so the page is cut here and the Cursor carries the
// offset, bound to the query and Library. Domain + ports only.
import { givenText, type InvalidCursor } from "../domain/kernel/cursor.js";
import { isKnownOlder } from "../domain/content-server/calibre-version.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import {
  foundNote,
  type FoundNotes,
  type NoNotesInCategory,
  type NoteFormMismatch,
  type NoteItemNotFound,
} from "../domain/notes/found-notes.js";
import { continueNoteCursor, nextNoteCursor, type NotePosition } from "../domain/notes/note-cursor.js";
import { NOTES_SINCE, type Note, type NoteRef } from "../domain/notes/note.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

type SearchNotesServer = Pick<ContentServer, "libraryInfo" | "note" | "notes">;

/** The ports searchNotes runs over. */
export interface SearchNotesPorts {
  server: SearchNotesServer;
  libraries: LibraryResolver;
  /** The Content Server URL a refusal names. */
  settings: Pick<Settings, "serverUrl">;
}

/** What one call asks for: a query, or a category and an item, unless its cursor carries the query. */
export interface SearchNotesRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre full-text query over the Notes and their items' names. */
  query?: string | undefined;
  /** With `item`: the Category of the one item whose whole Note is asked for. */
  category?: string | undefined;
  item?: string | undefined;
  /** Notes per page of a search. */
  limit: number;
  cursor?: string | undefined;
}

/** Everything a call can fail with; a refused form or Cursor names no Library. */
export type SearchNotesError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCursor<"other_search">
  | NoteFormMismatch
  | InLibrary<FailureInLibrary>;

/** A failure inside the resolved Library, before the use-case stamps its Library ID on it. */
type FailureInLibrary = ContentServerError | NoNotesInCategory | NoteItemNotFound;

/** What the call asks for, once its form is known: a search from an offset, or one item's Note. */
type Form = { kind: "search"; query: string; offset: number; boundLibraryId?: string } | { kind: "item"; ref: NoteRef };

const ONE_FORM: NoteFormMismatch = { code: "invalid_input", reason: "one_form" };

/** One page of the Notes a search finds, or one item's Note. */
export async function searchNotes(
  ports: SearchNotesPorts,
  request: SearchNotesRequest,
): Promise<Result<FoundNotes, SearchNotesError>> {
  const form = formOf(request);
  if (!form.ok) return form;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: form.value.kind === "search" ? form.value.boundLibraryId : undefined,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another search here.
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_search" })
      : err(library.error);
  }
  const libraryId = library.value;
  const found =
    form.value.kind === "search"
      ? await searchPage(ports.server, { libraryId, query: form.value.query, offset: form.value.offset }, request.limit)
      : await itemNote(ports, libraryId, form.value.ref);
  return inLibrary(libraryId, found);
}

/** The one form the call has, its cursor's search when it has one; refused when it has none or both. */
function formOf(request: SearchNotesRequest): Result<Form, InvalidCursor<"other_search"> | NoteFormMismatch> {
  // a value of blanks asks for nothing: it counts as none
  const query = givenText(request.query);
  const category = givenText(request.category);
  const item = givenText(request.item);
  const asksItem = category !== undefined || item !== undefined;
  if (request.cursor !== undefined) return cursorForm(request.cursor, request.query, asksItem);
  if (query !== undefined) return asksItem ? err(ONE_FORM) : ok({ kind: "search", query, offset: 0 });
  return category !== undefined && item !== undefined ? ok({ kind: "item", ref: { category, item } }) : err(ONE_FORM);
}

/** The cursor's search, when the call repeats only its query, never an item. */
function cursorForm(
  cursor: string,
  query: string | undefined,
  asksItem: boolean,
): Result<Form, InvalidCursor<"other_search">> {
  const continued = continueNoteCursor(cursor, { query });
  if (!continued.ok) return continued;
  // An item is the request's other form, not a value the Cursor holds: the Cursor module cannot see it.
  if (asksItem) return err({ code: "invalid_cursor", reason: "other_search" });
  const { query: held, offset, libraryId } = continued.value;
  return ok({ kind: "search", query: held, offset, boundLibraryId: libraryId });
}

/** The page of `limit` from the position on: Calibre gives every hit at once. */
async function searchPage(
  server: SearchNotesServer,
  start: NotePosition,
  limit: number,
): Promise<Result<FoundNotes, FailureInLibrary>> {
  const { libraryId, query, offset } = start;
  const hits = await server.notes(libraryId, query);
  if (!hits.ok) return hits;
  const all = hits.value;
  const notes = all.slice(offset, offset + limit);
  const nextCursor = nextNoteCursor(start, notes.length, all.length);
  return ok({
    libraryId,
    form: { kind: "search", query },
    total: all.length,
    offset,
    notes: notes.map((note) => foundNote(note)),
    nextCursor,
  });
}

/** One item's whole Note, on a Calibre with Note search: none is an answer, a missing item a failure. */
async function itemNote(
  { server, settings }: SearchNotesPorts,
  libraryId: string,
  ref: NoteRef,
): Promise<Result<FoundNotes, FailureInLibrary>> {
  const info = await server.libraryInfo();
  if (!info.ok) return info;
  // Refused as a search is, so both forms need one Calibre; an older one may lack the route and
  // answer a 404 that reads as a missing item, so it is never asked.
  if (isKnownOlder(info.value.calibreVersion, NOTES_SINCE)) {
    return err({ code: "calibre_too_old", retryable: false, url: settings.serverUrl, needed: NOTES_SINCE });
  }
  const held = await server.note(libraryId, ref);
  if (!held.ok) return held;
  const one = (notes: Note[]): FoundNotes => ({
    libraryId,
    form: { kind: "item", ref },
    total: notes.length,
    offset: 0,
    notes: notes.map((note) => foundNote(note)),
    nextCursor: null,
  });
  switch (held.value.found) {
    case "note":
      return ok(one([held.value.note]));
    case "no_note":
      return ok(one([]));
    case "no_item":
      return err({ code: "category_item_not_found", ...ref });
    case "no_notes_in_category":
      return err({ code: "invalid_input", reason: "no_notes_in_category", category: ref.category });
  }
}

/** searchNotes bound to its ports: what the tool injects (ADR-0021). */
export type SearchNotes = (request: SearchNotesRequest) => Promise<Result<FoundNotes, SearchNotesError>>;

/** Binds searchNotes to its ports; the Slice module calls it through provideOverPorts. */
export const createSearchNotes =
  (ports: SearchNotesPorts): SearchNotes =>
  (request) =>
    searchNotes(ports, request);

/** DI token for {@link SearchNotes}. */
export const SEARCH_NOTES = Symbol("SearchNotes");
