// Where a call of a paged Curation run starts (calibre_check_metadata, calibre_find_duplicates): the
// Library, the Cursor's position when the call has one, and the Books its book_ids name in that Library
// (#476). A domain service, since use-cases never call each other (ADR-0019).
import { distinctBookIds, needsLibrary, type ResolvedBookRef } from "../book/book-ref.js";
import type { InvalidCursor } from "../kernel/cursor.js";
import { err, ok, type Result } from "../kernel/result.js";
import { inLibrary, type InLibrary } from "../library/in-library.js";
import type { BoundToOtherLibrary, LibraryRequest } from "../library/library-choice.js";

/** The LibraryResolver as this step uses it, since domain/ cannot import a port. */
interface RunLibraries<Refused, Failure> {
  resolve: (request: LibraryRequest) => Promise<Result<string, Refused | BoundToOtherLibrary>>;
  bookIds: (libraryId: string, refs: readonly (number | string)[]) => Promise<Result<ResolvedBookRef[], Failure>>;
}

/** What the call names, and how its Cursor is read. */
export interface RunCall<Position> {
  library: string | undefined;
  refs: readonly (number | string)[];
  /** The Cursor's position, refused when the call repeats other Books; undefined without a Cursor. */
  continued: (
    bookIds: readonly ResolvedBookRef[] | undefined,
  ) => Result<Position | undefined, InvalidCursor<"other_run">>;
}

/** Where the run starts: `cursor` is the position to continue, and `bookIds` the Books of a new run. */
export interface RunStart<Position> {
  libraryId: string;
  cursor: Position | undefined;
  bookIds: ResolvedBookRef[];
}

const isBoundElsewhere = (error: object): error is BoundToOtherLibrary =>
  "code" in error && error.code === "bound_to_other_library";

/** The start of the run `call` asks for, or why its Cursor or its Library is refused. */
export async function startRun<Position extends { libraryId: string }, Refused extends object, Failure extends object>(
  libraries: RunLibraries<Refused, Failure>,
  { library: requested, refs, continued }: RunCall<Position>,
): Promise<Result<RunStart<Position>, Refused | InvalidCursor<"other_run"> | InLibrary<Failure>>> {
  // A uuid is a book id only in the run's Library, so it is compared with the Cursor's once that is known.
  const position = continued(needsLibrary(refs) ? undefined : refs);
  if (!position.ok) return position;
  const cursor = position.value;
  const library = await libraries.resolve({ requested, boundLibraryId: cursor?.libraryId, purpose: "read" });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another run here.
  if (!library.ok) {
    return isBoundElsewhere(library.error) ? err({ code: "invalid_cursor", reason: "other_run" }) : err(library.error);
  }
  const named = await libraries.bookIds(library.value, refs);
  if (!named.ok) return inLibrary(library.value, named);
  const same = continued(named.value);
  return same.ok ? ok({ libraryId: library.value, cursor, bookIds: distinctBookIds(named.value) }) : same;
}
