// Metadata checks (GLOSSARY: Metadata check, Metadata issue; ADR-0041): the rules a Book's Fields
// should meet, run over the Books of one check run, each failure a Metadata issue with its fix. This
// file holds the ISBN checks (#456); the Old server's other checks join it later. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { isbnToWrite, isValidIsbn, normalizeIsbn } from "../book/isbn.js";

/** Every Metadata check, in the order a run lists its issues. */
export const METADATA_CHECKS = ["no_isbn", "isbn_invalid", "isbn_not_13"] as const;

/** One Metadata check, by the name a call and an issue line give it. */
export type MetadataCheck = (typeof METADATA_CHECKS)[number];

/** `warn` asks for a fix; `info` is worth a look (a heuristic, a gap the narrowed run may show). */
export type IssueSeverity = "warn" | "info";

/** What a check reads of a Book: the Book summaries read gives it. */
export type CheckedBook = Pick<BookSummaryRecord, "id" | "title" | "identifiers">;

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
  if (named === undefined || named.length === 0) return [...METADATA_CHECKS];
  return METADATA_CHECKS.filter((check) => named.includes(check));
}

/** The Metadata issues of `books` under `checks` (in METADATA_CHECKS order, as checksOf gives them), by check, then Book id. */
export function runMetadataChecks(books: readonly CheckedBook[], checks: readonly MetadataCheck[]): MetadataIssue[] {
  const byId = books.toSorted((a, b) => a.id - b.id);
  return checks.flatMap((check) => byId.flatMap((book) => RULES[check](book) ?? []));
}

type Rule = (book: CheckedBook) => MetadataIssue | undefined;

/** The `isbn` identifier as stored, or undefined when the Book has none or only white space. */
function storedIsbn(book: CheckedBook): string | undefined {
  const isbn = book.identifiers["isbn"];
  return isbn === undefined || isbn.trim() === "" ? undefined : isbn;
}

/** What a check says of one Book it fails. */
interface Finding {
  message: string;
  fix: MetadataFix;
}

const issueOf = (book: CheckedBook, check: MetadataCheck, { message, fix }: Finding): MetadataIssue => ({
  bookId: book.id,
  title: book.title,
  check,
  severity: "warn",
  message,
  fix,
});

const RULES: Record<MetadataCheck, Rule> = {
  // split out of the Old server's missing_metadata (Spec #455): the list of Books to find an ISBN for
  no_isbn: (book) =>
    storedIsbn(book) === undefined
      ? issueOf(book, "no_isbn", {
          message: "No isbn identifier.",
          fix: {
            advice: "Find the ISBN printed in the Book's text and set it as identifiers.isbn.",
            tool: null,
            changes: null,
          },
        })
      : undefined,
  // the right ISBN is not known, so only advice (Q6): a typo, an X typed as 0
  isbn_invalid: (book) => {
    const isbn = storedIsbn(book);
    if (isbn === undefined || isValidIsbn(isbn)) return undefined;
    return issueOf(book, "isbn_invalid", {
      message: `ISBN "${isbn}" fails its checksum.`,
      fix: {
        advice: "Check the ISBN printed in the Book's text (a typo, an X typed as 0) and set the right one.",
        tool: null,
        changes: null,
      },
    });
  },
  // a valid ISBN in another form than this server writes (ADR-0033): the fix is ready (Q6)
  isbn_not_13: (book) => {
    const isbn = storedIsbn(book);
    if (isbn === undefined || !isValidIsbn(isbn)) return undefined;
    const isbn13 = isbnToWrite(isbn);
    if (isbn13 === isbn) return undefined;
    return issueOf(book, "isbn_not_13", {
      message: `ISBN "${isbn}" is stored ${formOf(isbn)}.`,
      fix: {
        advice: `Store it as the ISBN-13 ${isbn13}.`,
        tool: "calibre_update_book",
        changes: { identifiers: { isbn: isbn13 } },
      },
    });
  },
};

/** How a valid ISBN other than a bare ISBN-13 is stored. */
const formOf = (isbn: string): string => (normalizeIsbn(isbn).length === 10 ? "as ISBN-10" : "with hyphens or spaces");
