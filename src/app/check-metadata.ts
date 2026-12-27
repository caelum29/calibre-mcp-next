// Use-case: the Metadata checks of a Library or part of it (ADR-0041, #456): selects the Books (the
// whole Library, a Calibre query or book_ids, up to MAX_CHECKED_BOOKS), reads their summaries,
// runs the checks and gives one page of the Metadata issues with the counts over the whole
// run. no_text, only when asked for, follows the other checks' issues and downloads a batch of Books per
// page (#459). A Cursor continues the run it came from, and nothing else. Read-only. Domain + ports only.
import type { BookSummaryRecord } from "../domain/book/book.js";
import { bookIdsOf, distinctBookIds, namesUuid, type NamedBookId } from "../domain/book/book-ref.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import { ISBN_SCAN_BOUND } from "../domain/book/file-probe.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import {
  continueCheckCursor,
  encodeCheckCursor,
  nextCheckCursor,
  type CheckPosition,
} from "../domain/curation/check-cursor.js";
import {
  MAX_CHECKED_BOOKS,
  NO_TEXT_START_MS,
  type InvalidCheckCursor,
  type MetadataCheckRun,
  type SelectionBoth,
} from "../domain/curation/check-run.js";
import {
  checksOf,
  runMetadataChecks,
  type MetadataCheck,
  type MetadataIssue,
} from "../domain/curation/metadata-check.js";
import { checkTexts, type TextPage, type TextRunStopped } from "../domain/curation/text-check.js";
import { givenText } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { missingFrom } from "../domain/write/report-lines.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Clock, Settings } from "./ports/runtime.js";

type CheckMetadataServer = Pick<ContentServer, "bookSummaries" | "search" | "searchTerms" | "formatFile">;

/** What checkMetadata reads through: the Content Server, the Library choice, the converters, the clock and the Write gate. */
export interface CheckMetadataPorts {
  server: CheckMetadataServer;
  libraries: BookResolver;
  extractor: TextExtractor;
  /** Bounds a page of no_text by time. */
  clock: Clock;
  settings: Pick<Settings, "writeEnabled">;
}

/** One call of calibre_check_metadata, in camelCase; a Cursor continues the run it came from. */
export interface CheckMetadataRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression; omitted = the cursor's, else book_ids, else every Book. */
  query?: string | undefined;
  /** The Books to check by id or uuid; omitted = the cursor's, else the query, else every Book. */
  bookIds?: readonly (number | string)[] | undefined;
  /** The checks to run; omitted = the cursor's, else every check but no_text. */
  checks?: readonly MetadataCheck[] | undefined;
  /** Issue lines per page. */
  limit: number;
  cursor?: string | undefined;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** A refused Cursor or selection names no Library (#120). */
export type CheckMetadataError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCheckCursor
  | SelectionBoth
  | InLibrary<TextRunStopped>;

/** One page of a check run over the Books the request selects, or why the call is refused. */
export async function checkMetadata(
  ports: CheckMetadataPorts,
  request: CheckMetadataRequest,
): Promise<Result<MetadataCheckRun, CheckMetadataError>> {
  const startedAt = ports.clock.now();
  const query = givenText(request.query);
  const refs = request.bookIds ?? [];
  // Both named: neither is dropped in silence, as calibre_update_books does (old #214).
  if (query !== undefined && refs.length > 0) return err({ code: "invalid_input", reason: "selection_both" });
  const continued = (bookIds: readonly NamedBookId[] | undefined) =>
    request.cursor === undefined
      ? ok(undefined)
      : continueCheckCursor(request.cursor, { query, bookIds, checks: request.checks });
  // A uuid is a book id only in the run's Library, so it is compared with the Cursor's once that is known.
  const position = continued(namesUuid(refs) ? undefined : refs);
  if (!position.ok) return position;
  const cursor = position.value;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: cursor?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another run here.
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_run" })
      : err(library.error);
  }
  const bookIds = await ports.libraries.bookIds(library.value, refs);
  if (!bookIds.ok) return inLibrary(library.value, bookIds);
  const same = continued(bookIds.value);
  if (!same.ok) return same;
  const start = cursor ?? {
    libraryId: library.value,
    query: query ?? "",
    bookIds: distinctBookIds(bookIds.value),
    checks: checksOf(request.checks),
    offset: 0,
  };
  const selected = await selectBooks(ports.server, start);
  if (!selected.ok) return inLibrary(library.value, selected);
  // A filler-word hint would send the model to a search of Book text, which checks nothing.
  const search = { libraryId: start.libraryId, query: start.query, total: selected.value.matched };
  const hints = await searchHintsOf(ports.server, search, { fillerWords: false });
  const page = await pageOf(ports, request, { start, selected: selected.value, hints, startedAt });
  return page.ok ? page : inLibrary(library.value, page);
}

/** A run whose Books are read, before its checks. */
interface ReadRun {
  start: CheckPosition;
  selected: SelectedBooks;
  hints: string[];
  /** When the call began, by the clock port. */
  startedAt: number;
}

/** The page of a read run: issues of the other checks, or the next batch of no_text. */
async function pageOf(
  ports: CheckMetadataPorts,
  request: CheckMetadataRequest,
  { start, selected, hints, startedAt }: ReadRun,
): Promise<Result<MetadataCheckRun, TextRunStopped>> {
  const { books } = selected;
  const issues = runMetadataChecks(books, { checks: start.checks, narrowed: isNarrowed(start) });
  const parts = { limit: request.limit, writesOff: !ports.settings.writeEnabled, hints, issues };
  if (!isTextPage(start, issues.length)) return ok(runPage(start, selected, { ...parts, text: undefined }));
  const text = await textPage(ports, { start, books, startedAt }, request);
  return text.ok ? ok(runPage(start, selected, { ...parts, text: text.value })) : text;
}

const isNarrowed = ({ query, bookIds }: CheckPosition): boolean => query !== "" || bookIds.length > 0;

/** no_text follows the last issue of the other checks, and once begun it is never left again. */
const isTextPage = ({ checks, offset, text }: CheckPosition, fieldIssues: number): boolean =>
  checks.includes("no_text") && (text !== undefined || offset >= fieldIssues);

/** The next batch of a run's no_text check. */
function textPage(
  { server, extractor, clock }: CheckMetadataPorts,
  { start, books, startedAt }: { start: CheckPosition; books: BookSummaryRecord[]; startedAt: number },
  { limit, signal }: CheckMetadataRequest,
): Promise<Result<TextPage, TextRunStopped>> {
  const batch = { from: start.text, limit, mayStart: () => clock.now() - startedAt < NO_TEXT_START_MS };
  return checkTexts(books, batch, {
    download: (bookId, format) => server.formatFile(start.libraryId, bookId, format),
    extract: (format, bytes) => extractor.extract({ format, bytes }, signal, ISBN_SCAN_BOUND),
  });
}

/** The Books a run checks, read, with how many its selection names. */
interface SelectedBooks {
  books: BookSummaryRecord[];
  matched: number;
  notFound: NamedBookId[];
}

/** What a page shows of a run. */
interface PageParts {
  limit: number;
  writesOff: boolean;
  hints: string[];
  /** The issues of every check but no_text, over the whole run. */
  issues: MetadataIssue[];
  /** The batch of no_text this page is; undefined on a page of the other checks. */
  text: TextPage | undefined;
}

/** The page from the run's offset, with the counts over all the Books read. */
function runPage(
  start: CheckPosition,
  { books, matched, notFound }: SelectedBooks,
  { limit, writesOff, hints, issues, text }: PageParts,
): MetadataCheckRun {
  const page = text?.issues ?? issues.slice(start.offset, start.offset + limit);
  const { noText, unknown } = text?.position ?? { noText: 0, unknown: 0 };
  const countOf = (check: MetadataCheck) =>
    check === "no_text" ? noText : issues.filter((issue) => issue.check === check).length;
  const sent = sentExpression(start.query);
  return {
    libraryId: start.libraryId,
    // a run names Books one way (selection_both), so a query and book_ids never meet here
    query: start.query === "" ? null : start.query,
    sentQuery: sent.rewritten ? sent.query : null,
    hints,
    bookIds: start.bookIds.length === 0 ? null : start.bookIds,
    checks: start.checks,
    matched,
    booksRead: books.length,
    capped: matched > MAX_CHECKED_BOOKS,
    notFound,
    counts: start.checks.map((check) => ({ check, count: countOf(check) })),
    ...(start.checks.includes("no_text") && {
      textProgress: { checked: text?.checked ?? 0, total: books.length, unknown },
    }),
    total: issues.length + noText + unknown,
    offset: start.offset,
    issues: page,
    nextCursor: text ? nextTextCursor(start, text) : nextFieldCursor(start, page.length, issues.length),
    writesOff,
  };
}

/** The Cursor after a page of the other checks: their next page, else no_text when the run asks for it. */
function nextFieldCursor(start: CheckPosition, shown: number, total: number): string | null {
  const next = nextCheckCursor(start, shown, total);
  return next === null && start.checks.includes("no_text") ? encodeCheckCursor({ ...start, offset: total }) : next;
}

/** The Cursor after a batch of no_text, also one that lists nothing; null after the last Book. */
function nextTextCursor(start: CheckPosition, { issues, position, left }: TextPage): string | null {
  return left ? encodeCheckCursor({ ...start, offset: start.offset + issues.length, text: position }) : null;
}

/** The Books a run names, up to MAX_CHECKED_BOOKS of them: its book_ids, else what its query finds. */
async function selectBooks(
  server: CheckMetadataServer,
  { libraryId, query, bookIds }: CheckPosition,
): Promise<Result<SelectedBooks, ContentServerError>> {
  if (bookIds.length > 0) {
    const asked = bookIds.slice(0, MAX_CHECKED_BOOKS);
    const read = await server.bookSummaries(libraryId, bookIdsOf(asked));
    if (!read.ok) return read;
    return ok({ books: read.value, matched: bookIds.length, notFound: missingFrom(asked, read.value) });
  }
  const matched = await searchUpToCap(server, libraryId, query);
  if (!matched.ok) return matched;
  const read = await server.bookSummaries(
    libraryId,
    matched.value.bookIds.toSorted((a, b) => a - b),
  );
  return read.ok ? ok({ books: read.value, matched: matched.value.total, notFound: [] }) : read;
}

/** The first MAX_CHECKED_BOOKS Books the query finds, and how many it finds. */
function searchUpToCap(server: CheckMetadataServer, libraryId: string, query: string) {
  // The query goes to Calibre rewritten as calibre_find_books sends it (#237, #465, ADR-0042).
  return server.search(libraryId, sentExpression(query).query, { offset: 0, limit: MAX_CHECKED_BOOKS });
}

/** checkMetadata bound to its ports: what the tool injects (ADR-0021). */
export type CheckMetadata = (request: CheckMetadataRequest) => Promise<Result<MetadataCheckRun, CheckMetadataError>>;

/** Binds checkMetadata to its ports; the Curation module calls it through provideOverPorts. */
export const createCheckMetadata =
  (ports: CheckMetadataPorts): CheckMetadata =>
  (request) =>
    checkMetadata(ports, request);

/** DI token for {@link CheckMetadata}. */
export const CHECK_METADATA = Symbol("CheckMetadata");
