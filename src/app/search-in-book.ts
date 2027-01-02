// Use-case: the Passages of one Book text that match a query (calibre-mcp #637). Calibre's
// full-text search has no location below the Book, so this searches our own Book text from the
// BookTextSource port; each Passage's offset is where calibre_read_book reads on from. A regex
// goes through compileSafeRegex and runs on the RegexScanner port, under its time limit. A
// Passage Cursor continues the page before it and is refused, never restarted, when it belongs to
// another search or an older text (#148). Domain + ports only.
import { numericBookRef } from "../domain/book/book-ref.js";
import type { BookPassages, InvalidPassageCursor } from "../domain/passages/book-passages.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import {
  findPassages,
  MAX_MATCHES,
  passageAt,
  type PassageMatches,
  type PassageMode,
  type TextMatch,
} from "../domain/passages/passages.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { bookPlaces, placeAt } from "../domain/outline/place.js";
import { continuePassageCursor, nextPassageCursor, type PassagePosition } from "../domain/passages/passage-cursor.js";
import {
  compileSafeRegex,
  type InvalidPattern,
  type PatternTimeout,
  type SafeRegex,
} from "../domain/passages/safe-regex.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { RegexScanner } from "./ports/matching.js";

export interface SearchInBookPorts {
  libraries: BookResolver;
  texts: BookTextSource;
  scanner: RegexScanner;
}

export interface SearchInBookRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** A Format to search; omitted = the cursor's, else BookTextSource's choice. */
  format?: string | undefined;
  query: string;
  /** Omitted = the cursor's, else literal. */
  mode?: PassageMode | undefined;
  /** Most Passages to give, in text order. */
  limit: number;
  /** The nextCursor of the page before; omitted = the first page. */
  cursor?: string | undefined;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** What can fail once the Library is chosen: reading its Book text, or matching inside it. */
type PassagesError = BookTextError | InvalidPattern | PatternTimeout;

/** A refused Cursor names no Library, even after the Library is resolved (#120). */
export type SearchInBookError = PassagesError | LibraryNotFound | InvalidPassageCursor | InLibrary<PassagesError>;

const refuse = (reason: Exclude<InvalidPassageCursor["reason"], "unreadable" | "other_tool">) =>
  err<InvalidPassageCursor>({ code: "invalid_cursor", reason });

const NO_MATCH_HINT =
  "No Passage matches. Try fewer words or keyword mode (the words close together, in any order), or calibre_search_full_text to find which Books mention it.";

/** A page of `limit` Passages of the Book text that match the query, with how many match in all. */
export async function searchInBook(
  ports: SearchInBookPorts,
  request: SearchInBookRequest,
): Promise<Result<BookPassages, SearchInBookError>> {
  const { cursor: token, id, format, query, mode } = request;
  const bookId = numericBookRef(id);
  const cursor = token === undefined ? ok(undefined) : continuePassageCursor(token, { bookId, format, query, mode });
  if (!cursor.ok) return cursor;
  const position = cursor.value;
  // A cursor's search goes on with its own query and mode, which a blank query given with it leaves as they were.
  const asked: Asked = position
    ? { ...request, query: position.query, mode: position.mode }
    : { ...request, mode: mode ?? "literal" };
  // A refused pattern needs no Book text: refuse it before a possible conversion.
  const safeRegex = asked.mode === "regex" ? compileSafeRegex(asked.query) : undefined;
  if (safeRegex && !safeRegex.ok) return safeRegex;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: position?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another search here.
  if (!library.ok) return library.error.code === "bound_to_other_library" ? refuse("other_search") : err(library.error);
  const libraryId = library.value;
  const found = inLibrary(libraryId, await ports.libraries.bookId(libraryId, id));
  if (!found.ok) return found;
  // a uuid names its Book only now, so its Cursor is checked here
  if (position && position.bookId !== found.value) return refuse("other_search");
  return passagesIn(ports, { libraryId, bookId: found.value, request: asked, regex: safeRegex?.value, position });
}

/** The request with its mode settled: its own, the cursor's or literal. */
type Asked = SearchInBookRequest & { mode: PassageMode };

/** One search inside a Book: the Library already chosen, the request, its regex and cursor if any. */
interface InBookSearch {
  libraryId: string;
  bookId: number;
  request: Asked;
  regex: SafeRegex | undefined;
  position: PassagePosition | undefined;
}

/**
 * The page of Passages of the Book text that match, in the Library already chosen. Its failures
 * carry that Library's ID; a refused Cursor does not (#120).
 */
async function passagesIn(
  ports: SearchInBookPorts,
  search: InBookSearch,
): Promise<Result<BookPassages, InLibrary<PassagesError> | InvalidPassageCursor>> {
  const { libraryId, bookId, request, position } = search;
  const format = position?.format ?? request.format;
  const book = inLibrary(libraryId, await ports.texts.bookText({ libraryId, bookId, format, signal: request.signal }));
  // refused as calibre_read_book refuses its Cursor in this case
  if (!book.ok) return position && book.error.code === "format_not_found" ? refuse("text_changed") : book;
  const { text } = book.value;
  // A re-converted Book has another text: the cursor's index would name another Passage in it.
  if (position && text.length !== position.textLength) {
    return refuse("text_changed");
  }
  const found = inLibrary(libraryId, matchesIn(ports.scanner, text, search));
  if (!found.ok) return found;
  const { matches, more: capped } = found.value;
  // Every issued cursor names a match: none there means the text is not the one it was issued for.
  if (position && position.next >= matches.length) return refuse("text_changed");
  return ok(pageOf(search, { book: book.value, matches, capped }));
}

/** What a search found in one Book text: the text, its matches, and whether they were capped. */
interface BookMatches {
  book: BookText;
  matches: TextMatch[];
  capped: boolean;
}

/** The page the request names out of everything found, and the Cursor that continues it. */
function pageOf({ libraryId, bookId, request, position }: InBookSearch, found: BookMatches): BookPassages {
  const { book, matches } = found;
  const { text, format } = book;
  const start = position?.next ?? 0;
  const shown = matches.slice(start, start + request.limit);
  const { query, mode } = request;
  // one Outline for the whole page: building it is the costly part, each Place after it is not
  const places = bookPlaces(book);
  const shownFrom: PassagePosition = {
    libraryId,
    bookId,
    format,
    mode,
    query,
    textLength: text.length,
    next: start,
  };
  return {
    libraryId,
    bookId,
    format,
    query,
    mode,
    total: matches.length,
    totalCapped: found.capped,
    totalChars: text.length,
    first: shown.length === 0 ? 0 : start + 1,
    passages: shown.map((m) => ({ ...passageAt(text, m), ...placeAt(places, m.index) })),
    nextCursor: nextPassageCursor(shownFrom, shown.length, matches.length),
    hint: matches.length === 0 ? NO_MATCH_HINT : null,
  };
}

/** searchInBook bound to its ports: what the tool injects (ADR-0021). */
export type SearchInBook = (request: SearchInBookRequest) => Promise<Result<BookPassages, SearchInBookError>>;

/** Binds searchInBook to its ports; the Slice module calls it through provideOverPorts. */
export const createSearchInBook =
  (ports: SearchInBookPorts): SearchInBook =>
  (request) =>
    searchInBook(ports, request);

/** DI token for {@link SearchInBook}. */
export const SEARCH_IN_BOOK = Symbol("SearchInBook");

/**
 * The matches of the search, capped at MAX_MATCHES where they are found: a regex by the
 * RegexScanner, literal and keyword by findPassages.
 */
function matchesIn(
  scanner: RegexScanner,
  text: string,
  { request, regex }: InBookSearch,
): Result<PassageMatches, InvalidPattern | PatternTimeout> {
  const { query, mode } = request;
  if (regex) {
    const found = scanner.scan(regex, text, MAX_MATCHES);
    // the scanner knows only the compiled source; the caller reads the query as written
    return found.ok ? found : err({ ...found.error, pattern: query });
  }
  if (query.trim() === "") return err({ code: "invalid_pattern", pattern: query, reason: "it has no words" });
  return ok(findPassages(text, query, mode === "keyword" ? "keyword" : "literal"));
}
