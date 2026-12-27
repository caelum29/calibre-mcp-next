// A check run of calibre_check_metadata (GLOSSARY: Metadata check): the Books one call selects (the
// whole Library, a Calibre query or book_ids, capped), the counts per check over all of them, and
// one page of the Metadata issues, continued by a Cursor. Its limits and its text live here. Pure.
import type { ResolvedBookRef } from "../book/book-ref.js";
import type { Limit } from "../kernel/limit.js";
import type { InvalidCursor } from "../kernel/cursor.js";
import type { MetadataCheck, MetadataIssue } from "./metadata-check.js";

/** Most Books one run reads (Spec #455, Q5): a run past it says so and asks to narrow. */
export const MAX_CHECKED_BOOKS = 2000;

/**
 * Issue lines per page, within the ADR-0010 budget of about 8K tokens over both channels: measured
 * on #456, 50 lines with 60-character titles are 6.1K (no_isbn) to 7.6K (isbn_not_13) tokens, and
 * 100 lines are 12K to 15K, so the default is also the maximum. A page of author_sort_mismatch exceeds
 * the budget, as its lines also carry the call that applies the fix: with the same titles it is about
 * 9.3K with one author and 11K with two long ones.
 */
export const CHECK_ISSUES_LIMIT = { max: 50, default: 50, min: 1 } as const satisfies Limit;

/**
 * Books whose text one call checks at most (#459). Measured on a Library of mostly PDFs: a PDF takes
 * 0.5 s, an EPUB 4.7 s, a Book 1.2 s on average, so 20 take about 25 s and NO_TEXT_START_MS cuts that.
 */
export const NO_TEXT_BATCH = 20;

/**
 * No Book's text but the first is started once this much of the call has passed (#459): the client gives
 * a tool 60 s, and the last Book started may take its download and the 30 s of its extraction. Only a
 * Book slow in both goes past the 60 s.
 */
export const NO_TEXT_START_MS = 20_000;

/** How far the no_text check of a run has come, this page included (#459). */
export interface TextProgress {
  /** Books whose text was checked, so far. */
  checked: number;
  /** Books the run checks the text of. */
  total: number;
  /** Books, so far, whose text could not be read, so the check could not tell. */
  unknown: number;
}

/** How many issues one check found over the whole run. */
export interface CheckCount {
  check: MetadataCheck;
  count: number;
}

/** One page of a check run. */
export interface MetadataCheckRun {
  libraryId: string;
  /** The Calibre query that selected the Books; null when it was not a query. */
  query: string | null;
  /** The expression sent to Calibre for `query` when it differs from it; null otherwise. */
  sentQuery: string | null;
  /** The Search hints of `query` (#635); empty when there are none or it was not a query. */
  hints: string[];
  /** The book_ids that selected the Books; null when it was not book_ids. */
  bookIds: ResolvedBookRef[] | null;
  /** The checks run, in NAMED_CHECKS order. */
  checks: MetadataCheck[];
  /** How many Books the selection names: the query's matches, or the distinct book_ids. */
  matched: number;
  /** How many Books were read and checked. */
  booksRead: number;
  /** Whether the selection named more than MAX_CHECKED_BOOKS, so only that many were read. */
  capped: boolean;
  /** book_ids no Book of the Library has. */
  notFound: ResolvedBookRef[];
  /** Issues per check over the whole run, every check of the run, in its order; for no_text, the Books without text so far. */
  counts: CheckCount[];
  /** How far the no_text check has come; absent when the run does not ask for it. */
  textProgress?: TextProgress;
  /** Issues over the whole run; with no_text, the ones found so far. */
  total: number;
  /** Where this page starts in the run's issue list. */
  offset: number;
  issues: MetadataIssue[];
  nextCursor: string | null;
  /** Whether the Write gate is off, so calibre_update_book is not listed (Q18). */
  writesOff: boolean;
}

/** A Cursor this run cannot continue: another tool's, unreadable, or another selection or checks. */
export type InvalidCheckCursor = InvalidCursor<"other_run">;

/** The call names Books both by query and by book_ids. */
export interface SelectionBoth {
  code: "invalid_input";
  reason: "selection_both";
}
