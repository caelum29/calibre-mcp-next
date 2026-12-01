// What one calibre_update_books call did (#243, #244): the Preview of a change to many Books, the
// call that had nothing to change, the human's no, and the per-Book outcomes of an applied change. An
// Unconfirmed write is its own outcome, neither applied nor failed (GLOSSARY), decided with Artem. A
// search Selection's Preview counts what it does not list, so 500 Books stay readable (ADR-0035).
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { CategoryField } from "../library/category-item.js";
import type { FieldDiff } from "./book-update.js";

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
  /** The Fields besides tags that change, before and after; absent when none does (#246). */
  fields?: FieldDiff[];
}

/** The Fields that change on one Book, its tags first when they change, as a report lists them (#246). */
export function changedFieldsOf({ tags, fields = [] }: ChangedBook): FieldDiff[] {
  const tagsChange = tags.before.length !== tags.after.length || tags.before.some((tag, at) => tag !== tags.after[at]);
  return [...(tagsChange ? [{ field: "tags", before: tags.before, after: tags.after }] : []), ...fields];
}

/** A rename that changes only the case of a tag, and the Books it reaches beyond the Selection (#245). */
export interface CaseRename {
  from: string;
  to: string;
  /** How many Books of the Library carry the tag: Calibre renames it on each. */
  bookCount: number;
  /** How many of them the Selection does not name. */
  outsideCount: number;
}

/** A Category value the change writes in the Library's spelling instead of the case asked for (ADR-0039). */
export interface LibrarySpelling {
  /** The Field by its Calibre name (`series`, `#shelf`). */
  field: CategoryField;
  /** The value as the call gave it. */
  asked: string;
  /** The value as the Library already spells it, which the change writes. */
  written: string;
}

/** What every Preview holds: the Books it lists and the Confirmation that applies the change. */
interface PreviewBase {
  outcome: "preview";
  libraryId: string;
  /** The Books whose tags would change, in id order. */
  books: ChangedBook[];
  /** The signed Confirmation token of this Preview. */
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
  /** The renames that change only the case of a tag; absent when there are none. */
  caseRenames?: CaseRename[];
  /** The values written in the Library's spelling, not the case asked for; absent when there are none. */
  librarySpellings?: LibrarySpelling[];
  /** The call replaces each Book's whole tag list (`tags`), dropping every tag not in it (#246). */
  replacesTags?: true;
}

/** The Preview of a book_ids Selection: every changing Book, and the ids the rest are. */
export interface IdsPreview extends PreviewBase {
  /** Ids of the Books the change leaves as they are. */
  unchanged: number[];
  /** Ids the call asked for that are no Book of the Library. */
  notFound: number[];
}

/** The Preview of a search Selection: the first changing Books, and the rest counted. */
export interface SearchPreview extends PreviewBase {
  query: string;
  /** How many Books the search found. */
  found: number;
  /** Changing Books past the ones `books` lists: the Preview counts them, never lists them (#148's lesson: say what it holds). */
  unlistedCount: number;
  /** How many Books the change leaves as they are. */
  unchangedCount: number;
}

/** What the change would do, shown before anything changes, with the Confirmation that applies it. */
export type BulkUpdatePreview = IdsPreview | SearchPreview;

/** Whether a Preview is a search Selection's. */
export const isSearchPreview = (preview: BulkUpdatePreview): preview is SearchPreview => "query" in preview;

/** Every Book already is as the change would leave it: no Confirmation is asked. */
export interface NothingToChange {
  outcome: "nothing_to_change";
  libraryId: string;
  unchanged: number[];
  notFound: number[];
  /** The search that named the Books, for a search Selection. */
  query?: string;
}

/** The human said no to the Preview: nothing changed. */
export interface BulkUpdateDeclined {
  outcome: "declined";
  libraryId: string;
  /** The Books of a book_ids Selection; none for a search, which is not run again. */
  bookIds: number[];
  query?: string;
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
  query?: string;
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
