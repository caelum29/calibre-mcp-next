// Use-case: one change to many Books (calibre_update_books): a tag change (#243, #244, #245) or
// Fields set to one value (#246), checked by calibre_update_book's Field rules, each Category value in
// the Library's spelling (ADR-0039). A call without a Confirmation reads the Selection (by ids, or
// every page of a query up to its cap) and makes the Preview and its signed Confirmation (ADR-0003); a
// call with an accepted one reads the Selection again, writes each changed Book with its own set-fields
// in id order (ADR-0035), and stops at the first failed or Unconfirmed write (ADR-0027). Domain + ports only.
import type { BookSnapshot, BookVersion } from "../domain/book/book.js";
import { needsLibraryTerms, searchHints } from "../domain/book/search-hints.js";
import { escapeRegexParens } from "../domain/book/search-expression.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import { ratingColumnsOf, type FieldEdits, type InvalidInput } from "../domain/write/book-update.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  bulkBookOf,
  changedBookOf,
  declinedOf,
  idsSelection,
  planChange,
  previewOf,
  searchSelection,
  updatedOf,
  writeHeld,
  type PlannedBook,
  type SelectedBooks,
} from "../domain/write/bulk-selection.js";
import {
  canonicalChange,
  MAX_QUERY_BOOKS,
  planBulkUpdate,
  type BulkChange,
  type BulkUpdateInvalid,
  type BulkUpdatePlan,
  type NoBookMatches,
  type SelectionPlan,
} from "../domain/write/bulk-update.js";
import type {
  BookOutcome,
  BulkBook,
  BulkUpdate,
  ChangedBook,
  BulkUpdatePreview,
  BulkUpdateReport,
  NothingToChange,
} from "../domain/write/bulk-update-report.js";
import {
  callDigest,
  heldSince,
  OTHER_CALL,
  readBinding,
  type BindingFor,
  type ConfirmationRefused,
} from "../domain/write/confirmation.js";
import type { NoBookFound } from "../domain/write/removal.js";
import { missingFrom } from "../domain/write/report-lines.js";
import type { TagRename } from "../domain/write/tag-ops.js";
import type { CategoryItemRef, LibrarySpelling } from "../domain/library/category-item.js";
import { selectionSpelling, valuesToSpell } from "../domain/write/library-spelling.js";
import type { CategoryItems } from "./ports/category-items.js";
import type { ContentServer, ContentServerWrites, SetFieldsCall } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

type UpdateBooksServer = Pick<ContentServer, "bookSummaries" | "search" | "searchTerms">;

/** The ports updateBooks reads, writes and signs through. */
export interface UpdateBooksPorts {
  server: UpdateBooksServer;
  writes: Pick<ContentServerWrites, "setFields">;
  libraries: LibraryResolver;
  /** The Library spelling of a Category item no Book of the Selection carries (ADR-0039). */
  items: CategoryItems;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the Selection, its Library, the tag operations, and the human's answer to a Preview. */
export interface UpdateBooksRequest {
  ids?: readonly number[] | undefined;
  /** A Calibre search naming the Books instead of `ids`, up to MAX_QUERY_BOOKS (#244). */
  query?: string | undefined;
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  addTags?: readonly string[] | undefined;
  removeTags?: readonly string[] | undefined;
  /** Tags to rename on the Books of the Selection, each `from` in any case (#245). */
  renameTags?: readonly TagRename[] | undefined;
  /** The Fields to set on every Book, as calibre_update_book names them (#246). */
  fields?: FieldEdits | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Every way the call can fail as a whole; after the Library is resolved, a failure names it (#138). */
export type UpdateBooksError =
  | BulkUpdateInvalid
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | InLibrary<SelectionError | ConfirmationRefused>;

/** Preview the change `request` asks for, or apply the one its Confirmation accepted. */
export async function updateBooks(
  ports: UpdateBooksPorts,
  request: UpdateBooksRequest,
): Promise<Result<BulkUpdateReport, UpdateBooksError>> {
  // Checked before any read, so a refused call never reaches the Content Server.
  const plan = planBulkUpdate(request);
  if (!plan.ok) return plan;
  // The Confirmation binds the change too, so it cannot apply another change to the same Books.
  const call = callDigest(ports.signer, { ...plan.value, change: canonicalChange(plan.value.change) });
  if (!request.confirmation) return preview(ports, { ...plan.value, call }, request.library);
  const read = readBinding(ports.signer, request.confirmation.token, {
    purpose: "update_books",
    call,
    now: ports.clock.now(),
  });
  if (!read.ok) return read;
  const binding = read.value;
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: binding.libraryId,
    purpose: "write",
  });
  if (!library.ok) return library.error.code === "bound_to_other_library" ? err(OTHER_CALL) : err(library.error);
  if (!request.confirmation.accepted) return ok(declinedOf(library.value, binding, plan.value));
  return inLibrary(library.value, await apply({ ports, libraryId: library.value }, binding, plan.value));
}

/** The ports and the Library a call resolved: what every step after the resolution works in. */
interface Scope {
  ports: UpdateBooksPorts;
  libraryId: string;
}

/** A checked call with its digest. */
type DigestedPlan = BulkUpdatePlan & { call: string };

/** The Preview of the change in the Library the call names, with its signed Confirmation. */
async function preview(
  ports: UpdateBooksPorts,
  plan: DigestedPlan,
  requested: string | undefined,
): Promise<Result<BulkUpdatePreview | NothingToChange, UpdateBooksError>> {
  // A write may not fall back on the Default Library while more than one is served (ADR-0026).
  const library = await ports.libraries.resolve({ requested, purpose: "write" });
  if (!library.ok) return library;
  return inLibrary(library.value, await previewIn({ ports, libraryId: library.value }, plan));
}

async function previewIn(
  scope: Scope,
  plan: DigestedPlan,
): Promise<Result<BulkUpdatePreview | NothingToChange, SelectionError>> {
  const { ports, libraryId } = scope;
  const selected = await selectBooks(scope, plan);
  if (!selected.ok) return selected;
  const planned = await plannedBooks(scope, selected.value.books, plan.change);
  if (!planned.ok) return planned;
  const { books, spellings } = planned.value;
  const content = { libraryId, plan, selected: selected.value, call: plan.call, planned: books };
  const report = { serverUrl: ports.settings.serverUrl, librarySpellings: spellings };
  return ok(previewOf(ports.signer, { ...content, ...report }, ports.clock.now()));
}

/** Why a Selection gives no Books to preview. */
type SelectionError = ContentServerError | NoBookFound | NoBookMatches | BulkUpdateInvalid | InvalidInput;

/** The Books `plan` names: up to MAX_QUERY_BOOKS for a search, which must find at least one. */
async function selectBooks(scope: Scope, plan: SelectionPlan): Promise<Result<SelectedBooks, SelectionError>> {
  if ("ids" in plan) {
    const found = await summariesOf(scope, plan.ids);
    return found.ok ? idsSelection(plan.ids, found.value) : found;
  }
  const read = await readSearch(scope, plan.query);
  if (!read.ok) return read;
  const { total } = read.value;
  // The refusal over the cap carries no hint, so it costs no read.
  const hints = total > MAX_QUERY_BOOKS ? [] : await hintsOf(scope, plan.query, total);
  return searchSelection(plan.query, { ...read.value, hints });
}

/** The Search hints of a query, as calibre_find_books gives them (#464). */
async function hintsOf({ ports, libraryId }: Scope, query: string, total: number): Promise<string[]> {
  // A failed read costs the hint, not the Preview.
  const terms = needsLibraryTerms(query) ? await ports.server.searchTerms(libraryId) : undefined;
  // Filler words narrow a read, not a write Selection the human confirms from its Preview (#466).
  return searchHints({ query, total }, terms?.ok ? terms.value : undefined, { fillerWords: false });
}

/** The Books of a confirmed Selection, read again; books_changed when they are not the Preview's. */
async function reselect(
  scope: Scope,
  binding: BindingFor<"update_books">,
  plan: SelectionPlan,
): Promise<Result<SelectedBooks, ContentServerError | ConfirmationRefused>> {
  const read = await readAgain(scope, binding, plan);
  if (!read.ok) return read;
  const held = heldSince(scope.ports.signer, binding, read.value);
  if (held !== "held") return err(held);
  const { books } = read.value;
  return ok({ books, notFound: "ids" in plan ? missingFrom(plan.ids, books) : [] });
}

/** The Books a binding is about as they are now, read the way its shape asks, and how many there are. */
async function readAgain(
  scope: Scope,
  binding: BindingFor<"update_books">,
  plan: SelectionPlan,
): Promise<Result<{ found: number; books: BookSnapshot[] }, ContentServerError | ConfirmationRefused>> {
  if (binding.shape === "books") {
    const previewed = binding.books.map((book) => book.id);
    const current = await summariesOf(scope, previewed);
    return current.ok ? ok({ found: current.value.length, books: current.value }) : current;
  }
  // The call's digest binds the kind of Selection, so a search binding's call names a query.
  if (!("query" in plan)) return err(OTHER_CALL);
  // The query runs again: a Book that started to match after the Preview is not covered by its yes.
  const read = await readSearch(scope, plan.query);
  if (!read.ok) return read;
  const { total, books } = read.value;
  // Past the cap the Books were not read; the count alone differs from the Preview's.
  return ok({ found: total > MAX_QUERY_BOOKS ? total : books.length, books });
}

/** Each Book's plan under the change, and the spelling each Category value of the change is written in. */
interface SpelledPlan {
  /** Each Book of the Selection under the change. */
  books: PlannedBook[];
  /** Each Category value of the change, asked and written (ADR-0039). */
  spellings: LibrarySpelling[];
}

/**
 * Each Book under the change: each Category value in the Library's spelling (ADR-0039), its Fields
 * under calibre_update_book's rules, refused when the Library cannot take one (#246).
 */
async function plannedBooks(
  scope: Scope,
  books: readonly BookSnapshot[],
  change: BulkChange,
): Promise<Result<SpelledPlan, ContentServerError | InvalidInput>> {
  // A custom column the Library lacks is refused before any value costs a search.
  const values = valuesToSpell(books, change);
  if (!values.ok) return values;
  const spellings = await librarySpellings(scope, books, values.value);
  if (!spellings.ok) return spellings;
  const planned = planChange(books, change, spellings.value);
  return planned.ok ? ok({ books: planned.value, spellings: spellings.value }) : planned;
}

/** The accepted change: read the Selection again, refuse when it changed since the Preview, else write each Book. */
async function apply(
  scope: Scope,
  binding: BindingFor<"update_books">,
  plan: BulkUpdatePlan,
): Promise<Result<BulkUpdate, ContentServerError | ConfirmationRefused | InvalidInput>> {
  const current = await reselect(scope, binding, plan);
  if (!current.ok) return current;
  // Computed from the Fields re-read now, equal to the Preview's since no Book changed.
  const planned = await plannedBooks(scope, current.value.books, plan.change);
  if (!planned.ok) return planned;
  const books = await writeEach(scope, planned.value.books);
  return ok(updatedOf(scope.libraryId, { books, notFound: current.value.notFound }, plan));
}

/**
 * One set-fields write per changed Book, in id order (the Preview's, which its Confirmation keeps). A failed or Unconfirmed write stops the
 * loop, so a systemic refusal fails once; the Books written before it stay applied (old #213).
 */
async function writeEach(scope: Scope, planned: readonly PlannedBook[]): Promise<BookOutcome[]> {
  const outcomes: BookOutcome[] = [];
  let stopped = false;
  for (const plan of planned) {
    const base = bulkBook(scope, plan.book);
    if (!plan.changes) outcomes.push({ ...base, outcome: "unchanged" });
    else if (stopped) outcomes.push({ ...changedBookOf(base, plan), outcome: "not_attempted" });
    else {
      // Sequential on purpose: each outcome decides whether the next Book is written.
      const ratingColumns = ratingColumnsOf(plan.book.customFields);
      const outcome = await writeOne(scope, changedBookOf(base, plan), { changes: plan.writes, ratingColumns });
      stopped = outcome.outcome !== "applied";
      outcomes.push(outcome);
    }
  }
  return outcomes;
}

/** One Book's write, and when no answer came, one read of its Fields (ADR-0027); never retried (ADR-0025). */
async function writeOne(
  { ports, libraryId }: Scope,
  book: ChangedBook,
  { changes: writes, ratingColumns }: Required<Pick<SetFieldsCall, "changes" | "ratingColumns">>,
): Promise<BookOutcome> {
  const sent = await ports.writes.setFields({ libraryId, bookId: book.id, changes: writes, ratingColumns });
  if (sent.ok) return { ...book, outcome: "applied", confirmedByReRead: false };
  if (sent.error.code !== "write_unconfirmed") return { ...book, outcome: "failed", error: sent.error };
  const reread = await ports.server.bookSummaries(libraryId, [book.id]);
  // A failed read leaves it an Unconfirmed write.
  return writeHeld(reread.ok ? reread.value[0] : undefined, writes)
    ? { ...book, outcome: "applied", confirmedByReRead: true }
    : { ...book, outcome: "unconfirmed", error: sent.error };
}

const bulkBook = ({ ports, libraryId }: Scope, book: BookVersion): BulkBook =>
  bulkBookOf(ports.settings.serverUrl, libraryId, book);

/** The Books a search finds, as the Content Server has them; none read past MAX_QUERY_BOOKS. */
async function readSearch(
  scope: Scope,
  query: string,
): Promise<Result<{ total: number; books: BookSnapshot[] }, ContentServerError>> {
  const matched = await searchAll(scope, query);
  if (!matched.ok) return matched;
  const { total, ids } = matched.value;
  const books = await summariesOf(scope, ids);
  return books.ok ? ok({ total, books: books.value }) : books;
}

/**
 * The ids a search finds, every page of them, unless it finds more than MAX_QUERY_BOOKS. The query
 * goes with its regexes escaped again, as in calibre_find_books (#465); its ISBNs go as written.
 */
async function searchAll(
  { ports, libraryId }: Scope,
  written: string,
): Promise<Result<{ total: number; ids: number[] }, ContentServerError>> {
  const query = escapeRegexParens(written);
  const first = await ports.server.search(libraryId, query, { offset: 0, limit: MAX_QUERY_BOOKS });
  if (!first.ok) return first;
  const { total } = first.value;
  // Over the cap the call is refused, so the rest of the ids are never fetched.
  if (total > MAX_QUERY_BOOKS) return ok({ total, ids: [] });
  const ids = [...first.value.bookIds];
  // Sequential on purpose: each page starts where the last one ended.
  while (ids.length < total) {
    const page = await ports.server.search(libraryId, query, { offset: ids.length, limit: total - ids.length });
    if (!page.ok) return page;
    // The search found fewer Books while it was paged: what it found is the Selection.
    if (page.value.bookIds.length === 0) break;
    ids.push(...page.value.bookIds);
  }
  return ok({ total, ids });
}

/** Ids per Book summaries read: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** The Books of `ids` that exist, in id order, read in batches. */
async function summariesOf(
  { ports, libraryId }: Scope,
  ids: readonly number[],
): Promise<Result<BookSnapshot[], ContentServerError>> {
  const books: BookSnapshot[] = [];
  for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const batch = await ports.server.bookSummaries(libraryId, ids.slice(at, at + SUMMARY_BATCH));
    if (!batch.ok) return batch;
    books.push(...batch.value);
  }
  return ok(books.toSorted((a, b) => a.id - b.id));
}

/**
 * Each value in the spelling the Library already uses: from the Selection's Books first, else from
 * one CategoryItems lookup; a value the Library lacks keeps the caller's spelling. Calibre keeps one
 * item per name in any case, so another spelling would rename it on every Book (ADR-0039).
 */
async function librarySpellings(
  { ports, libraryId }: Scope,
  books: readonly BookSnapshot[],
  values: readonly CategoryItemRef[],
): Promise<Result<LibrarySpelling[], ContentServerError>> {
  const spellings: LibrarySpelling[] = [];
  // One value at a time: a call names a few values, and the first failed search ends the call.
  for (const value of values) {
    const own = selectionSpelling(books, value);
    const found = own === undefined ? await ports.items.lookup(libraryId, value) : undefined;
    if (found?.ok === false) return found;
    spellings.push({ field: value.field, asked: value.name, written: own ?? found?.value.spelling ?? value.name });
  }
  return ok(spellings);
}

/** updateBooks bound to its ports: what the tool injects (ADR-0021). */
export type UpdateBooks = (request: UpdateBooksRequest) => Promise<Result<BulkUpdateReport, UpdateBooksError>>;

/** Binds updateBooks to its ports; the Write module calls it through provideOverPorts. */
export const createUpdateBooks =
  (ports: UpdateBooksPorts): UpdateBooks =>
  (request) =>
    updateBooks(ports, request);

/** DI token for {@link UpdateBooks}. */
export const UPDATE_BOOKS = Symbol("UpdateBooks");
