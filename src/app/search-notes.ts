// Use-case: the Notes of one Library (#181), a text search a page at a time, or one Category item's
// whole Note. Calibre gives every hit at once, so the page is cut here and the Cursor carries the
// offset, bound to the query and Library. Domain + ports only.
import type { InvalidCursor } from "../domain/book/found-books.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type {
  FoundNotes,
  NoNotesInCategory,
  NoteFormMismatch,
  NoteItemNotFound,
  NoteRouteTooOld,
} from "../domain/notes/found-notes.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

/** The ports searchNotes runs over. */
export interface SearchNotesPorts {
  server: ContentServer;
  libraries: LibraryResolver;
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
  | InvalidCursor
  | NoteFormMismatch
  | InLibrary<ContentServerError | NoNotesInCategory | NoteItemNotFound | NoteRouteTooOld>;

/** One page of the Notes a search finds, or one item's Note. */
export function searchNotes(
  ports: SearchNotesPorts,
  request: SearchNotesRequest,
): Promise<Result<FoundNotes, SearchNotesError>> {
  throw new Error(`searchNotes: not implemented for ${request.limit} over ${typeof ports.server}`);
}
