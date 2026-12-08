// Metadata checks (GLOSSARY: Metadata check, Metadata issue; ADR-0041): the rules a Book's Fields
// should meet, run over the Books of one check run, each failure a Metadata issue with its fix. This
// file holds the ISBN checks (#456); the Old server's other checks join it later. Pure.
import type { Book } from "../book/book.js";

/** Every Metadata check, in the order a run lists its issues. */
export const METADATA_CHECKS = ["no_isbn", "isbn_invalid", "isbn_not_13"] as const;

export type MetadataCheck = (typeof METADATA_CHECKS)[number];

/** `warn` asks for a fix; `info` is worth a look (a heuristic, a gap the narrowed run may show). */
export type IssueSeverity = "warn" | "info";

/** What a check reads of a Book: the Book summaries read gives it. */
export type CheckedBook = Pick<Book, "id" | "title" | "identifiers">;

/** Field changes in the shape calibre_update_book takes them, ready to apply. */
export interface FixChanges {
  identifiers: Record<string, string>;
}

/** How a Metadata issue is fixed, when the fix is known. */
export interface MetadataFix {
  /** What to do, in words. */
  advice: string;
  /** The tool that applies `changes`; null when the fix is advice only. */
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
}

/** The checks a call names, in METADATA_CHECKS order without repeats; none named = every check. */
export function checksOf(named: readonly MetadataCheck[] | undefined): MetadataCheck[] {
  throw new Error(`not implemented: checksOf(${String(named)})`);
}

/** The Metadata issues of `books` under `checks`, sorted by check, then Book id. */
export function runMetadataChecks(books: readonly CheckedBook[], checks: readonly MetadataCheck[]): MetadataIssue[] {
  throw new Error(`not implemented: runMetadataChecks(${books.length}, ${checks.length})`);
}
