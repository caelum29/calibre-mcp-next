// What one calibre_update_books call did (#243): the Preview of a change to many Books, the call
// that had nothing to change, the human's no, and the per-Book outcomes of an applied change. An
// Unconfirmed write is its own outcome, neither applied nor failed (GLOSSARY), decided with Artem.
import type { ContentServerError } from "../content-server/content-server-error.js";

/** One Book of a report, with its page in Calibre's web UI for the human to check (ADR-0003 point 5). */
export interface BulkBook {
  id: number;
  title: string;
  authors: string[];
  link: string;
}

/** A Book's tags before and after the change. */
export interface TagDiff {
  before: string[];
  after: string[];
}

/** A Book the change reaches, and how. */
export interface ChangedBook extends BulkBook {
  tags: TagDiff;
}

/** What the change would do, shown before anything changes, with the Confirmation that applies it. */
export interface BulkUpdatePreview {
  outcome: "preview";
  libraryId: string;
  /** The Books whose tags would change, in id order. */
  books: ChangedBook[];
  /** Ids of the Books the change leaves as they are. */
  unchanged: number[];
  /** Ids the call asked for that are no Book of the Library. */
  notFound: number[];
  /** The signed Confirmation token of this Preview. */
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
}

/** Every Book already is as the change would leave it: no Confirmation is asked. */
export interface NothingToChange {
  outcome: "nothing_to_change";
  libraryId: string;
  unchanged: number[];
  notFound: number[];
}

/** The human said no to the Preview: nothing changed. */
export interface BulkUpdateDeclined {
  outcome: "declined";
  libraryId: string;
  bookIds: number[];
}

/** What happened to one Book of an applied change. */
export type BookOutcome =
  | (BulkBook & { outcome: "unchanged" })
  | (ChangedBook & {
      outcome: "applied";
      /** The answer was lost and one read showed the tags (ADR-0027). */ confirmedByReRead: boolean;
    })
  | (ChangedBook & { outcome: "failed"; error: ContentServerError })
  | (ChangedBook & { outcome: "unconfirmed"; error: ContentServerError })
  | (ChangedBook & { outcome: "not_attempted" });

/** An applied change: each Book's outcome in id order, stopped at the first failed or Unconfirmed write. */
export interface BulkUpdate {
  outcome: "updated";
  libraryId: string;
  books: BookOutcome[];
  notFound: number[];
  /** The failed and not attempted Books: a new call with these book_ids picks up where this one stopped. */
  retryIds: number[];
}

/** What one calibre_update_books call did. */
export type BulkUpdateReport = BulkUpdatePreview | NothingToChange | BulkUpdateDeclined | BulkUpdate;

/** The Books a report is about: the ones previewed or written, or the ones a declined call keeps. */
export function bulkUpdateBookIds(report: BulkUpdateReport): number[] {
  switch (report.outcome) {
    case "declined":
      return report.bookIds;
    case "nothing_to_change":
      return report.unchanged;
    default:
      return report.books.map((book) => book.id);
  }
}
