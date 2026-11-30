// The outcome of calibre_add_books, one per file (#33): added (with the Fields this server set
// after Calibre stored worse ones), a duplicate it did not upload, refused, or an Unconfirmed write.
// Builds the text the tool returns. Pure.
import type { Book } from "../book/book.js";
import type { FileProbe } from "../book/file-probe.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { ExtractionError } from "../book-text/extraction-error.js";
import type { FieldChanges } from "./field-values.js";

/** Why a path cannot be read: outside every add root, or no regular file there. */
export type PathRefusal =
  | { code: "path_not_allowed"; path: string; roots: readonly string[] }
  | { code: "file_not_found"; path: string };

/** Why a file was not added: its path, a damaged file, the duplicate check's read, or the upload. */
export type AddRefusal = PathRefusal | Extract<ExtractionError, { code: "file_corrupted" }> | ContentServerError;

/** A file Calibre added as a new Book. */
export interface AddedFile {
  outcome: "added";
  path: string;
  bookId: number;
  /** As stored after this server's fix; read from the file, so untrusted. */
  title: string;
  /** The Fields this server set after the upload, because Calibre stored worse ones. */
  fixed: string[];
  /** The set-fields write of the fix failed with this code; the Book stays as Calibre stored it. */
  fixFailed?: ContentServerError["code"] | undefined;
}

/** A file not uploaded, because the Library (or this call) already holds the Book. */
export interface DuplicateFile {
  outcome: "duplicate";
  path: string;
  /** The title the check used; read from the file, so untrusted. */
  title: string;
  /** The Books it duplicates, ascending; empty when Calibre found one this server cannot name. */
  duplicateOf: number[];
  /** `calibre`: this server's check passed, and Calibre's own title+author check refused it. */
  reason: "isbn" | "title" | "calibre";
}

/** A file not added, and why. */
export interface RefusedFile {
  outcome: "refused";
  path: string;
  error: AddRefusal;
}

/** A file whose upload got no answer: it may or may not be in the Library (ADR-0025, ADR-0027). */
export interface UnconfirmedFile {
  outcome: "unconfirmed";
  path: string;
}

/** What happened to one file. */
export type FileOutcome = AddedFile | DuplicateFile | RefusedFile | UnconfirmedFile;

/** The report of one call: its Library and one outcome per path, in the order given. */
export interface AddBooksReport {
  libraryId: string;
  files: FileOutcome[];
}

/**
 * The Fields to set on a Book Calibre just added, where it stored worse metadata than the probe:
 * a title that is a raw file name, or no ISBN when the probe found one. Empty when nothing is better.
 */
export function metadataFixes(stored: Book, probe: FileProbe): FieldChanges {
  throw new Error(`not implemented: metadataFixes(${stored.id}, ${probe.title})`);
}

/** What the model reads about one refusal: the cause and the next step. */
export function describeAddRefusal(error: AddRefusal): string {
  throw new Error(`not implemented: describeAddRefusal(${error.code})`);
}

/** The text of the report; `wrap` puts text read from a file inside the result's Untrusted fence. */
export function formatAddBooks(report: AddBooksReport, wrap: (text: string) => string): string {
  throw new Error(`not implemented: formatAddBooks(${report.files.length}, ${wrap("")})`);
}
