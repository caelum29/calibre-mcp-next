// The Books of a calibre_update_books Selection (GLOSSARY) as the use-case read them, and what its
// Confirmation binds: by ids, each Book's last_modified; by a query, the count and one digest of the
// Books, so a Book that started to match, left or changed means nothing is written (ADR-0035, #244).
// Also the Preview built over them: a search's lists its first changing Books and counts the rest. Pure.
import type { BookVersion } from "../book/book.js";
import { webUiLink } from "../book/book-details.js";
import { PREVIEW_BOOKS, type SelectionPlan } from "./bulk-update.js";
import type {
  BulkBook,
  BulkUpdateDeclined,
  BulkUpdatePreview,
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
import { mergeTags } from "./tag-ops.js";

/** The Books a Selection names, as the Content Server has them now. */
export interface SelectedBooks {
  /** In id order, the order Apply writes them in. */
  books: BookVersion[];
  /** Ids the call asked for that are no Book; none for a search. */
  notFound: number[];
  /** How many Books the search found; for book_ids, how many were found. */
  found: number;
}

/** What the Confirmation of a Preview binds: its Library, its Selection and the Books it read, its change. */
export interface PreviewBinding {
  libraryId: string;
  plan: SelectionPlan;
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
  return issueSearchConfirmation(signer, { ...common, query: plan.query, found: selected.found, digest }, now);
}

/** A search's Books read again: the same count and digest as its Preview, or why its yes no longer holds. */
export function searchRefusal(
  signer: ConfirmationSigner,
  confirmation: SearchConfirmation,
  current: SelectedBooks,
): ConfirmationRefused | undefined {
  const digest = selectionDigest(signer, current.books);
  if (!searchChangedSincePreview(confirmation, current.found, digest)) return undefined;
  return searchFoundOther(confirmation, current.found);
}

/** books_changed for a search: its digest names no Book, so the counts are what it can name. */
export const searchFoundOther = (confirmation: SearchConfirmation, now: number): ConfirmationRefused => ({
  code: "confirmation_invalid",
  reason: "books_changed",
  changed: [],
  gone: [],
  found: { previewed: confirmation.found, now },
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

/** One Book with the tags the change leaves it. */
export interface PlannedTags {
  book: BookVersion;
  tags: TagDiff;
  /** Whether the change adds or removes any tag of this Book. */
  changes: boolean;
}

/** Each Book's tags after adding `addTags` (in the Library's spelling) and dropping `removeTags`. */
export const planTags = (
  books: readonly BookVersion[],
  change: { addTags: readonly string[]; removeTags: readonly string[] },
): PlannedTags[] =>
  books.map((book) => {
    const merged = mergeTags(book.tags, change.addTags, change.removeTags);
    const changes = merged.added.length > 0 || merged.removed.length > 0;
    return { book, tags: { before: [...book.tags], after: merged.tags }, changes };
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

/** The human said no to the Preview this Confirmation was for. */
export const declinedOf = (libraryId: string, confirmation: Confirmation | SearchConfirmation): BulkUpdateDeclined => ({
  outcome: "declined",
  libraryId,
  bookIds: previewedIds(confirmation),
  ...queryOf(confirmation),
});

/** What a Preview is made of: the binding its Confirmation signs, each Book's planned tags, the web UI. */
export interface PreviewContent extends PreviewBinding {
  planned: readonly PlannedTags[];
  serverUrl: string;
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
    .map((p) => ({ ...bulkBookOf(content.serverUrl, libraryId, p.book), tags: p.tags }));
  // Nothing to approve: the human is not asked to confirm a no-op.
  if (changed.length === 0) {
    return { outcome: "nothing_to_change", libraryId, unchanged, notFound: selected.notFound, ...queryOf(plan) };
  }
  const issued = confirmationOf(signer, content, now);
  const base = {
    outcome: "preview",
    libraryId,
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
  } as const;
  if ("ids" in plan) return { ...base, books: changed, unchanged, notFound: selected.notFound };
  return {
    ...base,
    query: plan.query,
    found: selected.found,
    books: changed.slice(0, PREVIEW_BOOKS),
    more: Math.max(0, changed.length - PREVIEW_BOOKS),
    unchangedCount: unchanged.length,
  };
}
