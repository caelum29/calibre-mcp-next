// Use-case: one tag change to many Books (calibre_update_books, #243, #244, #245). A call without a
// Confirmation reads the Selection (by ids, or every page of a query up to its cap) and makes the
// Preview, with the reach of a change of case, and its signed Confirmation (ADR-0003); a call with an
// accepted one reads the Selection again, writes each changed Book with its own set-fields in id
// order (ADR-0035), and stops at the first failed or Unconfirmed write (ADR-0027). Domain + ports only.
import type { BookVersion } from "../domain/book/book.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { FieldEdits, InvalidInput } from "../domain/write/book-update.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  bulkBookOf,
  declinedOf,
  idsRefusal,
  missingFrom,
  planTags,
  previewOf,
  searchFoundOther,
  searchRefusal,
  updatedOf,
  type PlannedTags,
  type SelectedBooks,
} from "../domain/write/bulk-selection.js";
import {
  canonicalChange,
  caseOnlyRenames,
  confirmsPlan,
  exactTagQuery,
  MAX_QUERY_BOOKS,
  planBulkUpdate,
  type BulkUpdateInvalid,
  type BulkUpdatePlan,
  type NoBookMatches,
  type SelectionPlan,
  type TagOperations,
} from "../domain/write/bulk-update.js";
import type {
  BookOutcome,
  BulkBook,
  BulkUpdate,
  CaseRename,
  ChangedBook,
  BulkUpdatePreview,
  BulkUpdateReport,
  NothingToChange,
} from "../domain/write/bulk-update-report.js";
import {
  changeDigest,
  isSearchConfirmation,
  readSelectionConfirmation,
  type Confirmation,
  type ConfirmationRefused,
  type SearchConfirmation,
} from "../domain/write/confirmation.js";
import { matchesIntended } from "../domain/write/field-values.js";
import type { NoBookFound } from "../domain/write/removal.js";
import type { TagRename } from "../domain/write/tag-ops.js";
import { caseRenameReach, changesCase, inLibrarySpelling, tagsToSpell } from "../domain/write/tag-rename.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import { librarySpellings, readSearch, summariesOf } from "./update-books-reads.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

/** The ports updateBooks reads, writes and signs through. */
export interface UpdateBooksPorts {
  server: ContentServer;
  writes: Pick<ContentServerWrites, "setFields">;
  libraries: LibraryResolver;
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
  | InLibrary<
      ContentServerError | NoBookFound | NoBookMatches | BulkUpdateInvalid | InvalidInput | ConfirmationRefused
    >;

const OTHER_CALL = { code: "confirmation_invalid", reason: "other_call" } as const;

/** Preview the change `request` asks for, or apply the one its Confirmation accepted. */
export async function updateBooks(
  ports: UpdateBooksPorts,
  request: UpdateBooksRequest,
): Promise<Result<BulkUpdateReport, UpdateBooksError>> {
  // Checked before any read, so a refused call never reaches the Content Server.
  const plan = planBulkUpdate(request);
  if (!plan.ok) return plan;
  // The Confirmation binds the change, so it cannot apply another change to the same Books.
  const digest = changeDigest(ports.signer, canonicalChange(plan.value.change));
  if (!request.confirmation) return preview(ports, { ...plan.value, digest }, request.library);
  const read = readSelectionConfirmation(ports.signer, request.confirmation.token, {
    purpose: "update_books",
    now: ports.clock.now(),
  });
  if (!read.ok) return read;
  const confirmation = read.value;
  if (!confirmsPlan(confirmation, plan.value, digest)) return err(OTHER_CALL);
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: confirmation.libraryId,
    purpose: "write",
  });
  if (!library.ok) return library.error.code === "bound_to_other_library" ? err(OTHER_CALL) : err(library.error);
  if (!request.confirmation.accepted) return ok(declinedOf(library.value, confirmation));
  return inLibrary(library.value, await apply({ ports, libraryId: library.value }, confirmation, plan.value.change));
}

/** The ports and the Library a call resolved: what every step after the resolution works in. */
interface Scope {
  ports: UpdateBooksPorts;
  libraryId: string;
}

/** A checked call with the digest of its change. */
type DigestedPlan = BulkUpdatePlan & { digest: string };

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
  const planned = await plannedTags(scope, selected.value.books, plan.change);
  if (!planned.ok) return planned;
  const caseRenames = await caseRenamesOf(scope, selected.value.books, plan.change);
  if (!caseRenames.ok) return caseRenames;
  const content = { libraryId, plan, selected: selected.value, change: plan.digest, planned: planned.value };
  const serverUrl = ports.settings.serverUrl;
  return ok(previewOf(ports.signer, { ...content, serverUrl, caseRenames: caseRenames.value }, ports.clock.now()));
}

/** Each change of case that changes a Book of the Selection, with how many Books carry the tag (#245). */
async function caseRenamesOf({ ports, libraryId }: Scope, books: readonly BookVersion[], change: TagOperations) {
  const reach: CaseRename[] = [];
  // One rename at a time: a call renames a few tags, and the first failed search ends the Preview.
  for (const rename of caseOnlyRenames(change)) {
    if (!changesCase(books, rename)) continue;
    const found = await ports.server.search(libraryId, exactTagQuery(rename.from), { offset: 0, limit: 0 });
    if (!found.ok) return found;
    reach.push(caseRenameReach(books, rename, found.value.total));
  }
  return ok(reach);
}

/** Why a Selection gives no Books to preview. */
type SelectionError = ContentServerError | NoBookFound | NoBookMatches | BulkUpdateInvalid;

/** The Books `plan` names: up to MAX_QUERY_BOOKS for a search, which must find at least one. */
async function selectBooks(scope: Scope, plan: SelectionPlan): Promise<Result<SelectedBooks, SelectionError>> {
  if ("ids" in plan) {
    const found = await summariesOf(scope, plan.ids);
    if (!found.ok) return found;
    if (found.value.length === 0) return err({ code: "book_not_found", ids: plan.ids });
    return ok({ books: found.value, notFound: missingFrom(plan.ids, found.value) });
  }
  const read = await readSearch(scope, plan.query);
  if (!read.ok) return read;
  const { total, books } = read.value;
  if (total > MAX_QUERY_BOOKS) {
    return err({ code: "invalid_input", reason: "too_many_matches", count: total, max: MAX_QUERY_BOOKS });
  }
  if (books.length === 0) return err({ code: "book_not_found", query: plan.query });
  return ok({ books, notFound: [] });
}

/** The Books of a confirmed Selection, read again; books_changed when they are not the Preview's. */
async function reselect(
  scope: Scope,
  confirmation: Confirmation | SearchConfirmation,
): Promise<Result<SelectedBooks, ContentServerError | ConfirmationRefused>> {
  if (!isSearchConfirmation(confirmation)) {
    const current = await summariesOf(
      scope,
      confirmation.books.map((book) => book.id),
    );
    if (!current.ok) return current;
    const refused = idsRefusal(confirmation, current.value);
    if (refused) return err(refused);
    return ok({ books: current.value, notFound: missingFrom(confirmation.ids, confirmation.books) });
  }
  // The query runs again: a Book that started to match after the Preview is not covered by its yes.
  const read = await readSearch(scope, confirmation.query);
  if (!read.ok) return read;
  const { total, books } = read.value;
  // Past the cap the count already differs, and its Books were not read.
  if (total > MAX_QUERY_BOOKS) return err(searchFoundOther(confirmation, total));
  const selected = { books, notFound: [] };
  const refused = searchRefusal(scope.ports.signer, confirmation, selected);
  return refused ? err(refused) : ok(selected);
}

/** Each Book's tags after the change, its added and renamed-to tags in the Library's spelling (ADR-0035). */
async function plannedTags(
  scope: Scope,
  books: readonly BookVersion[],
  change: TagOperations,
): Promise<Result<PlannedTags[], ContentServerError>> {
  const known = books.flatMap((book) => book.tags);
  const spellings = await librarySpellings(scope, tagsToSpell(change), known);
  return spellings.ok ? ok(planTags(books, inLibrarySpelling(change, spellings.value))) : spellings;
}

/** The accepted change: read the Selection again, refuse when it changed since the Preview, else write each Book. */
async function apply(
  scope: Scope,
  confirmation: Confirmation | SearchConfirmation,
  change: TagOperations,
): Promise<Result<BulkUpdate, ContentServerError | ConfirmationRefused>> {
  const current = await reselect(scope, confirmation);
  if (!current.ok) return current;
  // Computed from the tags re-read now, equal to the Preview's since no Book changed.
  const planned = await plannedTags(scope, current.value.books, change);
  if (!planned.ok) return planned;
  const books = await writeEach(scope, planned.value);
  return ok(updatedOf(scope.libraryId, { books, notFound: current.value.notFound }, confirmation));
}

/**
 * One set-fields write per changed Book, in id order (the Preview's, which its Confirmation keeps). A failed or Unconfirmed write stops the
 * loop, so a systemic refusal fails once; the Books written before it stay applied (old #213).
 */
async function writeEach(scope: Scope, planned: readonly PlannedTags[]): Promise<BookOutcome[]> {
  const outcomes: BookOutcome[] = [];
  let stopped = false;
  for (const { book, tags, changes } of planned) {
    const base = bulkBook(scope, book);
    if (!changes) outcomes.push({ ...base, outcome: "unchanged" });
    else if (stopped) outcomes.push({ ...base, tags, outcome: "not_attempted" });
    else {
      // Sequential on purpose: each outcome decides whether the next Book is written.
      const outcome = await writeOne(scope, { ...base, tags });
      stopped = outcome.outcome !== "applied";
      outcomes.push(outcome);
    }
  }
  return outcomes;
}

/** One Book's write, and when no answer came, one read of its tags (ADR-0027); never retried (ADR-0025). */
async function writeOne({ ports, libraryId }: Scope, book: ChangedBook): Promise<BookOutcome> {
  const sent = await ports.writes.setFields(libraryId, book.id, { tags: book.tags.after });
  if (sent.ok) return { ...book, outcome: "applied", confirmedByReRead: false };
  if (sent.error.code !== "write_unconfirmed") return { ...book, outcome: "failed", error: sent.error };
  const reread = await ports.server.bookSummaries(libraryId, [book.id]);
  const now = reread.ok ? reread.value[0]?.tags : undefined;
  // A failed read leaves it an Unconfirmed write.
  return now !== undefined && matchesIntended("tags", now, book.tags.after)
    ? { ...book, outcome: "applied", confirmedByReRead: true }
    : { ...book, outcome: "unconfirmed", error: sent.error };
}

const bulkBook = ({ ports, libraryId }: Scope, book: BookVersion): BulkBook =>
  bulkBookOf(ports.settings.serverUrl, libraryId, book);

/** updateBooks bound to its ports: what the tool injects (ADR-0021). */
export type UpdateBooks = (request: UpdateBooksRequest) => Promise<Result<BulkUpdateReport, UpdateBooksError>>;

/** Binds updateBooks to its ports; the Write module calls it through provideOverPorts. */
export const createUpdateBooks =
  (ports: UpdateBooksPorts): UpdateBooks =>
  (request) =>
    updateBooks(ports, request);

/** DI token for {@link UpdateBooks}. */
export const UPDATE_BOOKS = Symbol("UpdateBooks");
