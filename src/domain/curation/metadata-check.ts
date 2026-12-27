// Metadata checks (GLOSSARY: Metadata check, Metadata issue; ADR-0041): the rules a Book's Fields
// should meet, run over the Books of one check run, each failure a Metadata issue with its fix. The
// rules themselves are in checks/ (#456, #458). Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { AUTHOR_CHECKS } from "./checks/author-checks.js";
import { FIELD_CHECKS } from "./checks/field-checks.js";
import { ISBN_CHECKS } from "./checks/isbn-checks.js";
import { seriesGaps } from "./checks/series-check.js";

/** The Metadata checks of a Book's Fields, which a run without `checks` runs, in the order it lists its issues (Spec #455). */
export const METADATA_CHECKS = [
  "missing_metadata",
  "no_isbn",
  "isbn_invalid",
  "isbn_not_13",
  "raw_filename_title",
  "authors_suspect",
  "author_sort_mismatch",
  "series_gaps",
] as const;

/** One Metadata check of a Book's Fields. */
export type FieldCheck = (typeof METADATA_CHECKS)[number];

/** Every check a call can name: `no_text` (#459) downloads files, so it runs only when named, after the others. */
export const NAMED_CHECKS = [...METADATA_CHECKS, "no_text"] as const;

/** One Metadata check, by the name a call and an issue line give it. */
export type MetadataCheck = (typeof NAMED_CHECKS)[number];

/** `warn` asks for a fix; `info` is worth a look (a heuristic, a gap the narrowed run may show). */
export type IssueSeverity = "warn" | "info";

/** What a check reads of a Book: the Book summaries read gives it. */
export interface CheckedBook {
  id: number;
  title: string;
  authors: string[];
  authorSort?: string | undefined;
  identifiers: Record<string, string>;
  tags: string[];
  publisher?: string | undefined;
  published?: string | undefined;
  series?: BookSummaryRecord["series"] | undefined;
}

/** The value a fix would set: identifiers as calibre_update_book takes them, or the author sort. */
export type FixChanges = { identifiers: Record<string, string> } | { authorSort: string };

/** How a Metadata issue is fixed, when the fix is known. */
export interface MetadataFix {
  /** What to do, in words. */
  advice: string;
  /** The tool that applies `changes`; null when no tool does. */
  tool: string | null;
  /** The ready change; null when the right value is not known. */
  changes: FixChanges | null;
}

/** One Book that fails one Metadata check (GLOSSARY: Metadata issue). */
export interface MetadataIssue {
  bookId: number;
  title: string;
  check: MetadataCheck;
  severity: IssueSeverity;
  message: string;
  fix: MetadataFix;
  /** The long values from outside the Library that `message` names, for the fence (#631); absent when none. */
  outside?: string[];
}

/** What a run asks of the checks. */
export interface CheckRunScope {
  /** The checks to run, in METADATA_CHECKS order, as checksOf gives them. */
  checks: readonly MetadataCheck[];
  /** Whether a query or book_ids chose the Books, so the Library may hold others. */
  narrowed: boolean;
}

/** The checks a call names, in METADATA_CHECKS order without repeats; none named = every check. */
export function checksOf(named: readonly MetadataCheck[] | undefined): MetadataCheck[] {
  if (named === undefined || named.length === 0) return [...METADATA_CHECKS];
  return METADATA_CHECKS.filter((check) => named.includes(check));
}

/** The Metadata issues of `books` in `scope`, by check, then Book id. */
export function runMetadataChecks(books: readonly CheckedBook[], scope: CheckRunScope): MetadataIssue[] {
  const byId = books.toSorted((a, b) => a.id - b.id);
  const rules = { ...FIELD_CHECKS, ...ISBN_CHECKS, ...AUTHOR_CHECKS };
  // no_text reads the Book's file, not its Fields: the use-case runs it, a batch of Books per call
  const ofFields = scope.checks.filter((check) => check !== "no_text");
  return ofFields.flatMap((check) =>
    // series_gaps reads a whole series, every other check one Book at a time
    check === "series_gaps" ? seriesGaps(byId, scope.narrowed) : byId.flatMap((book) => rules[check](book) ?? []),
  );
}
