// The Books of a calibre_update_books Selection (GLOSSARY) as the use-case read them, and what its
// Confirmation binds: by ids, each Book's last_modified; by a query, the count and one digest of the
// Books, so a Book that started to match, left or changed means nothing is written (ADR-0035, #244).
// Also each Book's plan under the change, tags and Fields with no phantom diff (#246), and the
// Preview built over them: a search's lists its first changing Books and counts the rest. Pure.
import type { BookSnapshot, BookVersion } from "../book/book.js";
import { webUiLink } from "../book/book-details.js";
import { err, ok, type Result } from "../kernel/result.js";
import {
  MAX_QUERY_BOOKS,
  PREVIEW_BOOKS,
  type BulkChange,
  type BulkUpdateInvalid,
  type NoBookMatches,
  type SelectionPlan,
} from "./bulk-update.js";
import type {
  BookOutcome,
  BulkBook,
  BulkUpdate,
  CaseRename,
  BulkUpdateDeclined,
  BulkUpdatePreview,
  ChangedBook,
  LibrarySpelling,
  NothingToChange,
  TagDiff,
} from "./bulk-update-report.js";
import {
  changesSincePreview,
  isSearchConfirmation,
  issueConfirmation,
  issueSearchConfirmation,
  searchChangedSincePreview,
  selectionDigest,
  type Confirmation,
  type ConfirmationRefused,
  type ConfirmationSigner,
  type IssuedConfirmation,
  type SearchConfirmation,
} from "./confirmation.js";
import {
  changesHeld,
  fieldChangesOf,
  pendingDiff,
  settableFieldsOf,
  type FieldDiff,
  type InvalidInput,
} from "./book-update.js";
import type { FieldChanges } from "./field-values.js";
import type { NoBookFound } from "./removal.js";
import { changeTags, type TagChange } from "./tag-ops.js";
import { differingSpellings, inLibrarySpelling } from "./library-spelling.js";

/** The Books a Selection names, as the Content Server has them now. */
export interface SelectedBooks {
  /** In id order, the order Apply writes them in. */
  books: BookSnapshot[];
  /** Ids the call asked for that are no Book; none for a search. */
  notFound: number[];
}

/** What the Confirmation of a Preview binds: its Library, its Selection and the Books it read, its change. */
export interface PreviewBinding {
  libraryId: string;
  /** The Selection, and the change when the Preview shows it: a whole tag list is warned about (#246). */
  plan: SelectionPlan & { change?: BulkChange };
  selected: SelectedBooks;
  /** Digest of the call's change. */
  change: string;
}

/** The signed Confirmation of a Preview, in its Selection's shape. */
export function confirmationOf(
  signer: ConfirmationSigner,
  { libraryId, plan, selected, change }: PreviewBinding,
  now: number,
): IssuedConfirmation {
  const books = selected.books.map(({ id, lastModified }) => ({ id, lastModified }));
  const common = { purpose: "update_books", libraryId, change } as const;
  if ("ids" in plan) return issueConfirmation(signer, { ...common, ids: plan.ids, books }, now);
  const digest = selectionDigest(signer, books);
  return issueSearchConfirmation(signer, { ...common, query: plan.query, found: selected.books.length, digest }, now);
}

/** A search's Books read again: the same count and digest as its Preview, or why its yes no longer holds. */
export function searchRefusal(
  signer: ConfirmationSigner,
  confirmation: SearchConfirmation,
  current: SelectedBooks,
): ConfirmationRefused | undefined {
  const digest = selectionDigest(signer, current.books);
  if (!searchChangedSincePreview(confirmation, current.books.length, digest)) return undefined;
  return searchFoundOther(confirmation, current.books.length);
}

/** books_changed for a search: its digest names no Book, so the counts are what it can name. */
export const searchFoundOther = (confirmation: SearchConfirmation, foundNow: number): ConfirmationRefused => ({
  code: "confirmation_invalid",
  reason: "books_changed",
  changed: [],
  gone: [],
  found: { previewed: confirmation.found, now: foundNow },
});

/** A book_ids Selection read again: undefined while every Book is as its Preview showed it. */
export function idsRefusal(
  confirmation: Confirmation,
  current: readonly BookVersion[],
): ConfirmationRefused | undefined {
  const { changed, gone } = changesSincePreview(confirmation, current);
  if (changed.length === 0 && gone.length === 0) return undefined;
  return { code: "confirmation_invalid", reason: "books_changed", changed, gone };
}

/** The ids no found Book has. */
export const missingFrom = (ids: readonly number[], found: readonly { id: number }[]): number[] => {
  const seen = new Set(found.map((book) => book.id));
  return ids.filter((id) => !seen.has(id));
};

/** The ids the Books of a Confirmation's Preview had, as a declined call names them; none for a search. */
export const previewedIds = (confirmation: Confirmation | SearchConfirmation): number[] =>
  isSearchConfirmation(confirmation) ? [] : confirmation.books.map((book) => book.id);

/** One Book with what the change does to it: the tags it leaves, the other Fields that change, the write. */
export interface PlannedBook {
  book: BookSnapshot;
  tags: TagDiff;
  /** The Fields besides tags whose stored value changes, before and after (#246). */
  fields: FieldDiff[];
  /** What its set-fields sends: only the Fields that change, tags among them (#246). */
  writes: FieldChanges;
  /** Whether the change changes anything of this Book. */
  changes: boolean;
}

/**
 * Each Book under the change: its tags after it, and of `fieldChanges` only what the Book does not
 * hold yet, so no diff is a phantom (#202).
 */
export const planBooks = (
  books: readonly BookSnapshot[],
  change: TagChange,
  fieldChanges: FieldChanges,
): PlannedBook[] =>
  books.map((book) => {
    const merged = changeTags(book.tags, change);
    const tagsChange = merged.added.length > 0 || merged.removed.length > 0;
    const fields = pendingDiff(settableFieldsOf(book), fieldChanges);
    const pending = Object.entries(fieldChanges).filter(([field]) => fields.some((diff) => diff.field === field));
    const writes = { ...(tagsChange && { tags: merged.tags }), ...Object.fromEntries(pending) };
    const tags = { before: [...book.tags], after: merged.tags };
    return { book, tags, fields, writes, changes: tagsChange || fields.length > 0 };
  });

/** A Book the change reaches, with its tags and the other Fields that change; none listed when only tags do. */
export const changedBookOf = (base: BulkBook, { tags, fields }: Pick<PlannedBook, "tags" | "fields">): ChangedBook => ({
  ...base,
  tags,
  ...(fields.length > 0 && { fields }),
});

/** One Book of a report, with its page in Calibre's web UI (ADR-0003 point 5). */
export const bulkBookOf = (serverUrl: string, libraryId: string, book: BookVersion): BulkBook => ({
  id: book.id,
  title: book.title,
  authors: [...book.authors],
  link: webUiLink(serverUrl, libraryId, book.id),
});

/** The query of a search Selection, for the reports that name it. */
export const queryOf = (named: SelectionPlan | Confirmation | SearchConfirmation): { query?: string } =>
  "query" in named ? { query: named.query } : {};

/** An applied change: each Book's outcome, and the failed and not attempted ones to retry. */
export const updatedOf = (
  libraryId: string,
  { books, notFound }: { books: BookOutcome[]; notFound: number[] },
  confirmation: Confirmation | SearchConfirmation,
): BulkUpdate => ({
  outcome: "updated",
  libraryId,
  books,
  notFound,
  retryIds: books.filter((b) => b.outcome === "failed" || b.outcome === "not_attempted").map((b) => b.id),
  ...queryOf(confirmation),
});

/** The human said no to the Preview this Confirmation was for. */
export const declinedOf = (libraryId: string, confirmation: Confirmation | SearchConfirmation): BulkUpdateDeclined => ({
  outcome: "declined",
  libraryId,
  bookIds: previewedIds(confirmation),
  ...queryOf(confirmation),
});

/** What a Preview is made of: the binding its Confirmation signs, each Book's plan, the web UI. */
export interface PreviewContent extends PreviewBinding {
  planned: readonly PlannedBook[];
  serverUrl: string;
  /** The renames that change only the case of a tag, with their reach (#245). */
  caseRenames: readonly CaseRename[];
  /** Each Category value of the change with the spelling it is written in (ADR-0039). */
  librarySpellings: readonly LibrarySpelling[];
}

/**
 * The Preview and its signed Confirmation: every changing Book for book_ids; for a search the first
 * PREVIEW_BOOKS and the rest counted. No Book changing asks no Confirmation.
 */
export function previewOf(
  signer: ConfirmationSigner,
  content: PreviewContent,
  now: number,
): BulkUpdatePreview | NothingToChange {
  const { libraryId, plan, selected, planned } = content;
  const unchanged = planned.filter((p) => !p.changes).map((p) => p.book.id);
  const changed = planned
    .filter((p) => p.changes)
    .map((p) => changedBookOf(bulkBookOf(content.serverUrl, libraryId, p.book), p));
  // Nothing to approve: the human is not asked to confirm a no-op.
  if (changed.length === 0) {
    return { outcome: "nothing_to_change", libraryId, unchanged, notFound: selected.notFound, ...queryOf(plan) };
  }
  const issued = confirmationOf(signer, content, now);
  const spellings = differingSpellings(content.librarySpellings);
  const base = {
    outcome: "preview",
    libraryId,
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
    ...(content.caseRenames.length > 0 && { caseRenames: [...content.caseRenames] }),
    ...(spellings.length > 0 && { librarySpellings: spellings }),
    ...(plan.change?.replaceTags !== undefined && ({ replacesTags: true } as const)),
  } as const;
  if ("ids" in plan) return { ...base, books: changed, unchanged, notFound: selected.notFound };
  return {
    ...base,
    query: plan.query,
    found: selected.books.length,
    books: changed.slice(0, PREVIEW_BOOKS),
    unlistedCount: Math.max(0, changed.length - PREVIEW_BOOKS),
    unchangedCount: unchanged.length,
  };
}

/**
 * Each Book under the change, each Category value in the Library's `spellings` (ADR-0039) and its
 * Fields under calibre_update_book's rules, or why the Library cannot take one (#246).
 */
export function planChange(
  books: readonly BookSnapshot[],
  change: BulkChange,
  spellings: readonly LibrarySpelling[],
): Result<PlannedBook[], InvalidInput> {
  // Every Book of a Library has the same custom columns, so the first one's are the Library's.
  const spelled = inLibrarySpelling(change, spellings);
  const fieldChanges = fieldChangesOf(books[0]?.customFields ?? [], spelled.fields ?? {});
  if (!fieldChanges.ok) return fieldChanges;
  return ok(planBooks(books, spelled, fieldChanges.value));
}

/** Whether a Book read back after a write with no answer holds every Field the write sent (ADR-0027). */
export const writeHeld = (book: BookSnapshot | undefined, writes: FieldChanges): boolean =>
  book !== undefined && changesHeld(settableFieldsOf(book), writes);

/** The Books of a book_ids Selection that exist, or book_not_found when none does. */
export const idsSelection = (ids: number[], found: BookSnapshot[]): Result<SelectedBooks, NoBookFound> =>
  found.length === 0 ? err({ code: "book_not_found", ids }) : ok({ books: found, notFound: missingFrom(ids, found) });

/** The Books a search found, or why they make no Selection: over MAX_QUERY_BOOKS, or none. */
export function searchSelection(
  query: string,
  { total, books }: { total: number; books: BookSnapshot[] },
): Result<SelectedBooks, NoBookMatches | BulkUpdateInvalid> {
  if (total > MAX_QUERY_BOOKS) {
    return err({ code: "invalid_input", reason: "too_many_matches", count: total, max: MAX_QUERY_BOOKS });
  }
  return books.length === 0 ? err({ code: "book_not_found", query }) : ok({ books, notFound: [] });
}
