// Use-case: the Passages of one Book text that match a query (calibre-mcp #637). Calibre's
// full-text search has no location below the Book, so this searches our own Book text from the
// BookTextSource port; each Passage's offset is where calibre_read_book reads on from. A regex
// goes through compileSafeRegex and runs on the RegexScanner port, under its time limit.
// Domain + ports only.
import type { BookPassages } from "../domain/passages/book-passages.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import { chooseLibrary, type LibraryNotFound } from "../domain/library/library-choice.js";
import { findKeywords, findLiteral, MAX_MATCHES, passageAt, type PassageMode } from "../domain/passages/passages.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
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
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to search; omitted = BookTextSource's choice. */
  format?: string | undefined;
  query: string;
  mode: PassageMode;
  /** Most Passages to give, in text order. */
  limit: number;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** What can fail once the Library is chosen: reading its Book text, or matching inside it. */
type PassagesError = BookTextError | InvalidPattern | PatternTimeout;

export type SearchInBookError = PassagesError | LibraryNotFound | InLibrary<PassagesError>;

const NO_MATCH_HINT =
  "No Passage matches. Try fewer words or keyword mode (the words close together, in any order), or calibre_search_full_text to find which Books mention it.";

/** The first `limit` Passages of the Book text that match the query, with how many match in all. */
export async function searchInBook(
  ports: SearchInBookPorts,
  request: SearchInBookRequest,
): Promise<Result<BookPassages, SearchInBookError>> {
  // A refused pattern needs no Book text: refuse it before a possible conversion.
  const safeRegex = request.mode === "regex" ? compileSafeRegex(request.query) : undefined;
  if (safeRegex && !safeRegex.ok) return safeRegex;
  const info = await ports.server.libraryInfo();
  if (!info.ok) return info;
  const library = chooseLibrary(info.value, request.library);
  if (!library.ok) return library;
  const search = { libraryId: library.value, request, regex: safeRegex?.value };
  return inLibrary(library.value, await passagesIn(ports, search));
}

/** One search inside a Book: the Library already chosen, the request, its compiled regex if any. */
interface InBookSearch {
  libraryId: string;
  request: SearchInBookRequest;
  regex: SafeRegex | undefined;
}

/** The Passages of the Book text that match, in the Library already chosen. */
async function passagesIn(
  ports: SearchInBookPorts,
  { libraryId, request, regex }: InBookSearch,
): Promise<Result<BookPassages, PassagesError>> {
  const book = await ports.texts.bookText({
    libraryId,
    bookId: request.id,
    format: request.format,
    signal: request.signal,
  });
  if (!book.ok) return book;
  const { text, format } = book.value;
  const found = regex ? ports.scanner.scan(regex, text, MAX_MATCHES) : textMatches(text, request);
  if (!found.ok) return found;
  const { matches, more } = found.value;
  return ok({
    libraryId,
    bookId: request.id,
    format,
    query: request.query,
    mode: request.mode,
    total: matches.length,
    more,
    totalChars: text.length,
    passages: matches.slice(0, request.limit).map((m) => passageAt(text, m)),
    hint: matches.length === 0 ? NO_MATCH_HINT : null,
  });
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
