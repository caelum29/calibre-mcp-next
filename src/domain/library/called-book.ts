// Which Book a call means: its Library, and the Book in it, refused when the call's Cursor is bound to
// another of either. A domain service, since use-cases never call each other (ADR-0019).
import type { InvalidCursor } from "../kernel/cursor.js";
import { err, ok, type Result } from "../kernel/result.js";
import { inLibrary, type InLibrary } from "./in-library.js";
import { isBoundElsewhere, type BoundToOtherLibrary, type LibraryRequest } from "./library-choice.js";

/** The BookResolver as this step uses it, since domain/ cannot import a port. */
interface CallLibraries<Refused, Failure> {
  resolve: (request: LibraryRequest) => Promise<Result<string, Refused | BoundToOtherLibrary>>;
  bookId: (libraryId: string, ref: number | string) => Promise<Result<number, Failure>>;
}

/** A Book by its Library ID and its numeric id there. */
export interface CalledBook {
  libraryId: string;
  bookId: number;
}

/** What the call names, and what its Cursor is bound to. */
export interface BookCall<Reason extends string> {
  /** Library ID or display name; undefined = the Cursor's Library, else the default one. */
  library: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** The Cursor's Library and Book; undefined without a Cursor. */
  boundTo: CalledBook | undefined;
  /** The caller's reason for a Cursor of another Library or Book. */
  otherReason: Reason;
}

/**
 * The Book `call` means. A failure after the Library is resolved carries its ID; a refused Cursor carries
 * none, as the call did not act on it (#120).
 */
export async function calledBook<Reason extends string, Refused extends object, Failure extends object>(
  libraries: CallLibraries<Refused, Failure>,
  { library: requested, id, boundTo, otherReason }: BookCall<Reason>,
): Promise<Result<CalledBook, Refused | InvalidCursor<Reason> | InLibrary<Failure>>> {
  const refused = () => err<InvalidCursor<Reason>>({ code: "invalid_cursor", reason: otherReason });
  const library = await libraries.resolve({ requested, boundLibraryId: boundTo?.libraryId, purpose: "read" });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is the caller's reason here.
  if (!library.ok) return isBoundElsewhere(library.error) ? refused() : err(library.error);
  const libraryId = library.value;
  const found = inLibrary(libraryId, await libraries.bookId(libraryId, id));
  if (!found.ok) return found;
  // a uuid names its Book only now, so its Cursor is checked here
  if (boundTo && boundTo.bookId !== found.value) return refused();
  return ok({ libraryId, bookId: found.value });
}
