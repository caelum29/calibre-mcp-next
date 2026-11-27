// Use-case: the Passages of one Book text that match a query (calibre-mcp #637). Calibre's
// full-text search has no location below the Book, so this searches our own Book text from the
// BookTextSource port; each Passage's offset is where calibre_read_book reads on from. A regex
// goes through compileSafeRegex and runs on the RegexScanner port, under its time limit. A
// Passage Cursor continues the page before it and is refused, never restarted, when it belongs to
// another search or an older text (#148). Domain + ports only.
import type { BookPassages, InvalidPassageCursor } from "../domain/passages/book-passages.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import { chooseLibrary, type LibraryNotFound } from "../domain/library/library-choice.js";
import {
  findKeywords,
  findLiteral,
  MAX_MATCHES,
  passageAt,
  type PassageMode,
  type TextMatch,
} from "../domain/passages/passages.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { decodePassageCursor, encodePassageCursor, type PassagePosition } from "../domain/passages/passage-cursor.js";
import {
  compileSafeRegex,
  type InvalidPattern,
  type PatternTimeout,
  type SafeRegex,
} from "../domain/passages/safe-regex.js";
import type { BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { RegexScan, RegexScanner } from "./ports/matching.js";

export interface SearchInBookPorts {
  server: ContentServer;
  texts: BookTextSource;
  scanner: RegexScanner;
}

export interface SearchInBookRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to search; omitted = the cursor's, else BookTextSource's choice. */
  format?: string | undefined;
  query: string;
  mode: PassageMode;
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

const refuse = (reason: InvalidPassageCursor["reason"]) =>
  err<InvalidPassageCursor>({ code: "invalid_cursor", reason });

const NO_MATCH_HINT =
  "No Passage matches. Try fewer words or keyword mode (the words close together, in any order), or calibre_search_full_text to find which Books mention it.";

/** A page of `limit` Passages of the Book text that match the query, with how many match in all. */
export async function searchInBook(
  ports: SearchInBookPorts,
  request: SearchInBookRequest,
): Promise<Result<BookPassages, SearchInBookError>> {
  const cursor = cursorOf(request);
  if (!cursor.ok) return cursor;
  const position = cursor.value;
  // A refused pattern needs no Book text: refuse it before a possible conversion.
  const safeRegex = request.mode === "regex" ? compileSafeRegex(request.query) : undefined;
  if (safeRegex && !safeRegex.ok) return safeRegex;
  const info = await ports.server.libraryInfo();
  if (!info.ok) return info;
  const library = chooseLibrary(info.value, request.library ?? position?.libraryId);
  if (!library.ok) return library;
  // Checked after the name is resolved: "My Books" and "My_Books" are the same Library.
  if (position && position.libraryId !== library.value) return refuse("other_search");
  return passagesIn(ports, { libraryId: library.value, request, regex: safeRegex?.value, position });
}

/** One search inside a Book: the Library already chosen, the request, its regex and cursor if any. */
interface InBookSearch {
  libraryId: string;
  request: SearchInBookRequest;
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
  const { libraryId, request, regex, position } = search;
  const format = position?.format ?? request.format;
  const book = inLibrary(
    libraryId,
    await ports.texts.bookText({ libraryId, bookId: request.id, format, signal: request.signal }),
  );
  if (!book.ok) return book;
  const { text } = book.value;
  // A re-converted Book has another text: the cursor's index would name another Passage in it.
  if (position && (book.value.format !== position.format || text.length !== position.textLength)) {
    return refuse("text_changed");
  }
  const scan: Result<RegexScan, InvalidPattern | PatternTimeout> = regex
    ? ports.scanner.scan(regex, text, MAX_MATCHES)
    : textMatches(text, request);
  const found = inLibrary(libraryId, scan);
  if (!found.ok) return found;
  const { matches, more: capped } = found.value;
  // Every issued cursor names a match: none there means the text is not the one it was issued for.
  if (position && position.next >= matches.length) return refuse("text_changed");
  return ok(pageOf(search, { text, format: book.value.format, matches, capped }));
}

/** What a search found in one Book text: the text, its Format, its matches, and whether they were capped. */
interface BookMatches {
  text: string;
  format: string;
  matches: TextMatch[];
  capped: boolean;
}

/** The page the request names out of everything found, and the Cursor that continues it. */
function pageOf({ libraryId, request, position }: InBookSearch, found: BookMatches): BookPassages {
  const { text, format, matches } = found;
  const start = position?.next ?? 0;
  const shown = matches.slice(start, start + request.limit);
  const next = start + shown.length;
  const { query, mode } = request;
  const nextPosition: PassagePosition = {
    libraryId,
    bookId: request.id,
    format,
    mode,
    query,
    textLength: text.length,
    next,
  };
  return {
    libraryId,
    bookId: request.id,
    format,
    query,
    mode,
    total: matches.length,
    totalCapped: found.capped,
    totalChars: text.length,
    first: shown.length === 0 ? 0 : start + 1,
    passages: shown.map((m) => passageAt(text, m)),
    nextCursor: next < matches.length ? encodePassageCursor(nextPosition) : null,
    hint: matches.length === 0 ? NO_MATCH_HINT : null,
  };
}

/** The request's cursor, checked against the Book, Format, query and mode the call names; none without one. */
function cursorOf(request: SearchInBookRequest): Result<PassagePosition | undefined, InvalidPassageCursor> {
  if (request.cursor === undefined) return ok(undefined);
  const position = decodePassageCursor(request.cursor);
  if (!position) return refuse("unreadable");
  const otherFormat = request.format !== undefined && request.format.toLowerCase() !== position.format;
  const otherQuery = position.query !== request.query || position.mode !== request.mode;
  if (position.bookId !== request.id || otherFormat || otherQuery) return refuse("other_search");
  return ok(position);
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

/** Literal or keyword matches, capped at MAX_MATCHES like the RegexScanner's. */
function textMatches(text: string, { query, mode }: SearchInBookRequest): Result<RegexScan, InvalidPattern> {
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length === 0) return err({ code: "invalid_pattern", pattern: query, reason: "it has no words" });
  const all = mode === "keyword" ? findKeywords(text, words) : findLiteral(text, query.trim());
  return ok({ matches: all.slice(0, MAX_MATCHES), more: all.length > MAX_MATCHES });
}
